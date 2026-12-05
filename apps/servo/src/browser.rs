//! Tabs, the delegate Servo calls back, and the requests the host sends.

use crate::{emit, input, UserEvent};
use base64::Engine as _;
use zic_servo_protocol::{DialogKind, Envelope, Event, Output, Reply, Request, TabId};
use serde_json::{json, Map, Value};
use servo::{
    CreateNewWebViewRequest, DevicePoint, EmbedderControl, InputEvent, InputEventId, InputEventResult, JSValue,
    LoadStatus, Modifiers, MouseButtonAction, MouseButtonEvent, MouseMoveEvent, RenderingContext, RgbaImage,
    Opts, Preferences, Servo, ServoBuilder, SimpleDialog, SoftwareRenderingContext, UserContentManager, UserScript, WebView,
    WebViewBuilder, WebViewDelegate, WebViewPoint, WheelDelta, WheelEvent, WheelMode, WindowRenderingContext,
};

/// Counts the work a page schedules, so the host can tell when an action's effects have landed.
const PAGE_WORK: &str = include_str!("../../../crates/browser/scripts/page_work.js");
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    rc::Rc,
    time::{Duration, Instant},
};
use url::Url;
use winit::{
    dpi::{LogicalSize, PhysicalSize},
    event::{MouseScrollDelta, WindowEvent},
    event_loop::{ActiveEventLoop, EventLoopProxy},
    raw_window_handle::{HasDisplayHandle, HasWindowHandle},
    window::Window,
};

/// Work held for a tab, run with the hub once the tab can take it.
type Deferred = Box<dyn FnOnce(&Hub)>;

/// The viewport of a tab without a window.
const HEADLESS_SIZE: PhysicalSize<u32> = PhysicalSize::new(1280, 800);

struct Waker(EventLoopProxy<UserEvent>);

impl servo::EventLoopWaker for Waker {
    fn clone_box(&self) -> Box<dyn servo::EventLoopWaker> {
        Box::new(Waker(self.0.clone()))
    }
    fn wake(&self) {
        let _ = self.0.send_event(UserEvent::Wake);
    }
}

struct Tab {
    id: TabId,
    view: WebView,
}

struct Shown {
    window: Window,
    context: Rc<WindowRenderingContext>,
}

/// State shared by the request handlers and the delegate. Only the main thread touches it, and no
/// borrow is held while Servo spins or a webview drops, because Servo calls the delegate from
/// inside a spin.
struct Hub {
    tabs: RefCell<Vec<Tab>>,
    next: Cell<TabId>,
    focused: Cell<Option<TabId>>,
    dialogs: RefCell<HashMap<TabId, SimpleDialog>>,
    /// The load status last reported for each tab. Servo can report Complete again after
    /// HeadParsed for the same page, and never reports Started for a tab's first load.
    loads: RefCell<HashMap<TabId, LoadStatus>>,
    /// Webviews with a new frame, painted after the spin.
    dirty: RefCell<Vec<WebView>>,
    shown: Option<Rc<Shown>>,
    /// A headless context made at start-up. The first one costs about 600 ms of graphics set-up,
    /// which would otherwise land on the first tab an agent opens.
    spare: RefCell<Option<Rc<dyn RenderingContext>>>,
    /// Input events the page has not handled yet, with their tab and when they were sent. Servo
    /// queues input and runs it at the next rendering update, after scripts sent meanwhile.
    unhandled: RefCell<HashMap<InputEventId, (TabId, Instant)>>,
    /// Scripts and screenshots held until their tab has handled the input sent before them, so
    /// they see its effect, as they would in a browser that runs input in order.
    after_input: RefCell<Vec<(TabId, Deferred)>>,
    /// Scripts every page runs as it starts.
    content: Rc<UserContentManager>,
}

fn no_tab(tab: TabId) -> String {
    format!("No tab {tab}.")
}

impl Hub {
    /// Where a new tab renders: the window, or a software context of its own.
    fn context(&self) -> Result<Rc<dyn RenderingContext>, String> {
        if let Some(spare) = self.spare.borrow_mut().take() {
            return Ok(spare);
        }
        match &self.shown {
            Some(shown) => Ok(shown.context.clone()),
            None => Ok(Rc::new(
                SoftwareRenderingContext::new(HEADLESS_SIZE).map_err(|e| format!("No rendering context: {e:?}"))?,
            )),
        }
    }

    fn scale(&self) -> euclid::Scale<f32, servo::DeviceIndependentPixel, servo::DevicePixel> {
        euclid::Scale::new(self.shown.as_ref().map_or(1.0, |s| s.window.scale_factor() as f32))
    }

    fn add(&self, view: WebView) -> TabId {
        let id = self.next.get();
        self.next.set(id + 1);
        self.tabs.borrow_mut().push(Tab { id, view });
        id
    }

    fn tab_of(&self, view: &WebView) -> Option<TabId> {
        self.tabs.borrow().iter().find(|t| t.view.id() == view.id()).map(|t| t.id)
    }

    fn view(&self, tab: TabId) -> Result<WebView, String> {
        self.tabs.borrow().iter().find(|t| t.id == tab).map(|t| t.view.clone()).ok_or_else(|| no_tab(tab))
    }

    fn send_input(&self, tab: TabId, events: impl IntoIterator<Item = InputEvent>) -> Result<Option<Value>, String> {
        let view = self.view(tab)?;
        for event in events {
            let id = view.notify_input_event(event);
            self.unhandled.borrow_mut().insert(id, (tab, Instant::now()));
        }
        Ok(Some(Value::Null))
    }

    /// Run `work` once `tab` has handled the input sent to it so far.
    fn after_input(&self, tab: TabId, work: Deferred) {
        self.after_input.borrow_mut().push((tab, work));
        self.release();
    }

    /// Run the held work of every tab with no input left to handle. Servo reports every event it
    /// is given, but one lost in a closing page would hold its tab, so input stops counting after
    /// a second.
    fn release(&self) {
        let busy: Vec<TabId> = {
            let mut unhandled = self.unhandled.borrow_mut();
            unhandled.retain(|_, (_, sent)| sent.elapsed() < Duration::from_secs(1));
            unhandled.values().map(|(tab, _)| *tab).collect()
        };
        let ready: Vec<Deferred> = {
            let mut held = self.after_input.borrow_mut();
            let (ready, wait) = held.drain(..).partition(|(tab, _)| !busy.contains(tab));
            *held = wait;
            ready.into_iter().map(|(_, work)| work).collect()
        };
        for work in ready {
            work(self);
        }
    }

    fn focused_view(&self) -> Option<WebView> {
        self.focused.get().and_then(|t| self.view(t).ok())
    }

    fn focus(&self, tab: TabId) -> Result<(), String> {
        let views: Vec<(TabId, WebView)> = self.tabs.borrow().iter().map(|t| (t.id, t.view.clone())).collect();
        if !views.iter().any(|(id, _)| *id == tab) {
            return Err(no_tab(tab));
        }
        for (id, view) in views {
            if id == tab {
                view.show();
                view.set_focused(true);
                self.set_title(view.page_title());
            } else {
                view.hide();
            }
        }
        self.focused.set(Some(tab));
        if let Some(shown) = &self.shown {
            shown.window.request_redraw();
        }
        Ok(())
    }

    fn set_title(&self, title: Option<String>) {
        if let Some(shown) = &self.shown {
            let title = title.filter(|t| !t.is_empty());
            shown.window.set_title(&title.map_or("Zic".to_owned(), |t| format!("{t} - Zic")));
        }
    }

    /// Forget a tab. The caller drops the returned webview after every borrow has ended.
    fn remove(&self, tab: TabId) -> Option<WebView> {
        let view = {
            let mut tabs = self.tabs.borrow_mut();
            let at = tabs.iter().position(|t| t.id == tab)?;
            tabs.remove(at).view
        };
        self.loads.borrow_mut().remove(&tab);
        let dialog = self.dialogs.borrow_mut().remove(&tab);
        drop(dialog);
        if self.focused.get() == Some(tab) {
            self.focused.set(None);
            let last = self.tabs.borrow().last().map(|t| t.id);
            if let Some(last) = last {
                let _ = self.focus(last);
            }
        }
        Some(view)
    }
}

impl WebViewDelegate for Hub {
    fn notify_new_frame_ready(&self, view: WebView) {
        self.dirty.borrow_mut().push(view);
    }

    fn notify_load_status_changed(&self, view: WebView, status: LoadStatus) {
        let Some(tab) = self.tab_of(&view) else { return };
        let last = self.loads.borrow_mut().insert(tab, status);
        let complete = |s: Option<LoadStatus>| s == Some(LoadStatus::Complete);
        if status == LoadStatus::Complete {
            if !complete(last) {
                emit(Output::Event(Event::LoadComplete {
                    tab,
                    url: view.url().map(|u| u.to_string()).unwrap_or_default(),
                    title: view.page_title().unwrap_or_default(),
                }));
            }
        } else if status == LoadStatus::Started || last.is_none() {
            emit(Output::Event(Event::LoadStarted { tab }));
        } else if complete(last) {
            // HeadParsed straight after Complete: the same page reporting again, not a new load.
            self.loads.borrow_mut().insert(tab, LoadStatus::Complete);
        }
    }

    fn notify_url_changed(&self, view: WebView, url: Url) {
        if let Some(tab) = self.tab_of(&view) {
            emit(Output::Event(Event::UrlChanged { tab, url: url.to_string() }));
        }
    }

    fn notify_page_title_changed(&self, view: WebView, title: Option<String>) {
        let Some(tab) = self.tab_of(&view) else { return };
        if self.focused.get() == Some(tab) {
            self.set_title(title.clone());
        }
        emit(Output::Event(Event::TitleChanged { tab, title: title.unwrap_or_default() }));
    }

    fn notify_closed(&self, view: WebView) {
        if let Some(tab) = self.tab_of(&view) {
            let removed = self.remove(tab);
            drop(removed);
            emit(Output::Event(Event::Closed { tab }));
        }
    }

    fn notify_crashed(&self, view: WebView, reason: String, _backtrace: Option<String>) {
        if let Some(tab) = self.tab_of(&view) {
            emit(Output::Event(Event::Crashed { tab, reason }));
        }
    }

    fn show_embedder_control(&self, view: WebView, control: EmbedderControl) {
        // Other controls (pickers, menus) are dropped, which cancels them.
        let EmbedderControl::SimpleDialog(dialog) = control else { return };
        let Some(tab) = self.tab_of(&view) else { return };
        let kind = match &dialog {
            SimpleDialog::Alert(_) => DialogKind::Alert,
            SimpleDialog::Confirm(_) => DialogKind::Confirm,
            SimpleDialog::Prompt(_) => DialogKind::Prompt,
        };
        let message = dialog.message().to_owned();
        let replaced = self.dialogs.borrow_mut().insert(tab, dialog);
        drop(replaced);
        emit(Output::Event(Event::Dialog { tab, kind, message }));
    }

    fn request_create_new(&self, parent: WebView, request: CreateNewWebViewRequest) {
        let Ok(context) = self.context() else { return };
        let view = request
            .builder(context)
            .hidpi_scale_factor(self.scale())
            .user_content_manager(Rc::clone(&self.content))
            .delegate(parent.delegate())
            .build();
        let url = view.url().map(|u| u.to_string()).unwrap_or_default();
        let opener = self.tab_of(&parent);
        let tab = self.add(view);
        if self.shown.is_some() {
            let _ = self.focus(tab);
        }
        emit(Output::Event(Event::Opened { tab, opener, url }));
    }

    fn notify_input_event_handled(&self, _view: WebView, event: InputEventId, _result: InputEventResult) {
        let handled = self.unhandled.borrow_mut().remove(&event);
        if handled.is_some() {
            self.release();
        }
    }
}

pub struct Browser {
    servo: Servo,
    hub: Rc<Hub>,
    /// The pointer in window device pixels.
    pointer: (f64, f64),
    modifiers: Modifiers,
    pub exit: bool,
    /// Last, so Servo has saved its files before another process may take the profile.
    _profile: Option<crate::profile::Profile>,
}

impl Browser {
    pub fn new(
        event_loop: &ActiveEventLoop,
        proxy: EventLoopProxy<UserEvent>,
        headless: bool,
        profile: Option<std::path::PathBuf>,
        parent: Option<isize>,
    ) -> Result<Browser, String> {
        // Taken before anything else: a second window on the same profile must not start.
        let held = profile.as_deref().map(crate::profile::open).transpose()?;
        let shown = if headless {
            None
        } else {
            let mut attributes =
                Window::default_attributes().with_title("Zic").with_inner_size(LogicalSize::new(1280.0, 800.0));
            if let Some(parent) = parent {
                // Inside another program's window: no frame, and hidden until it is told where to go.
                use winit::raw_window_handle::{RawWindowHandle, Win32WindowHandle};
                let handle = std::num::NonZeroIsize::new(parent).ok_or("--parent needs a window handle")?;
                // SAFETY: the handle comes from the program that started this one and owns the parent window.
                attributes = unsafe { attributes.with_parent_window(Some(RawWindowHandle::Win32(Win32WindowHandle::new(handle)))) }
                    .with_decorations(false)
                    .with_visible(false);
            }
            let window = event_loop.create_window(attributes).map_err(|e| format!("Could not open the window: {e}"))?;
            let context = {
                let display = event_loop.display_handle().map_err(|e| e.to_string())?;
                let handle = window.window_handle().map_err(|e| e.to_string())?;
                WindowRenderingContext::new(display, handle, window.inner_size())
                    .map_err(|e| format!("Could not render to the window: {e:?}"))?
            };
            context.make_current().map_err(|e| format!("Could not render to the window: {e:?}"))?;
            Some(Rc::new(Shown { window, context: Rc::new(context) }))
        };
        // Servo keeps cookies, local storage and the like in `config_dir`, and writes them when it shuts down.
        let opts = Opts { config_dir: profile, ..Opts::default() };
        // Servo 0.8 ships IntersectionObserver turned off. Sites such as bbc.com call it while
        // rendering and fail with "IntersectionObserver is not defined" without it.
        let preferences = Preferences { dom_intersection_observer_enabled: true, ..Preferences::default() };
        let servo = ServoBuilder::default()
            .opts(opts)
            .preferences(preferences)
            .event_loop_waker(Box::new(Waker(proxy)))
            .build();
        servo.setup_logging();
        let hub = Rc::new(Hub {
            tabs: RefCell::default(),
            next: Cell::new(1),
            focused: Cell::new(None),
            dialogs: RefCell::default(),
            loads: RefCell::default(),
            dirty: RefCell::default(),
            shown,
            spare: RefCell::default(),
            unhandled: RefCell::default(),
            after_input: RefCell::default(),
            content: Rc::new(UserContentManager::new(&servo)),
        });
        hub.content.add_script(Rc::new(UserScript::new(PAGE_WORK.to_owned(), None)));
        if hub.shown.is_none() {
            *hub.spare.borrow_mut() = hub.context().ok();
        }
        Ok(Browser { servo, hub, pointer: (0.0, 0.0), modifiers: Modifiers::empty(), exit: false, _profile: held })
    }

    pub fn spin(&mut self) {
        self.servo.spin_event_loop();
        // Held work whose input Servo lost, once that input stops counting.
        self.hub.release();
        let dirty = std::mem::take(&mut *self.hub.dirty.borrow_mut());
        if dirty.is_empty() {
            return;
        }
        match &self.hub.shown {
            Some(shown) => shown.window.request_redraw(),
            None => {
                for view in dirty {
                    view.paint();
                }
            },
        }
    }

    pub fn handle(&mut self, Envelope { id, request }: Envelope) {
        match self.request(id, request) {
            Ok(Some(value)) => emit(Output::Reply(Reply::new(id, Ok(value)))),
            Ok(None) => {},
            Err(e) => emit(Output::Reply(Reply::new(id, Err(e)))),
        }
    }

    /// The reply now, or `None` when a Servo callback sends it later.
    fn request(&mut self, id: u64, request: Request) -> Result<Option<Value>, String> {
        let hub = Rc::clone(&self.hub);
        let done = |v: Value| Ok(Some(v));
        match request {
            Request::Open { url } => {
                let url = Url::parse(url.as_deref().unwrap_or("about:blank")).map_err(|e| format!("Bad URL: {e}"))?;
                let view = WebViewBuilder::new(&self.servo, hub.context()?)
                    .url(url)
                    .hidpi_scale_factor(hub.scale())
                    .user_content_manager(Rc::clone(&hub.content))
                    .delegate(hub.clone())
                    .build();
                let tab = hub.add(view);
                if hub.shown.is_some() || hub.focused.get().is_none() {
                    hub.focus(tab)?;
                }
                done(json!({ "tab": tab }))
            },
            Request::Close { tab } => {
                let view = hub.remove(tab).ok_or_else(|| no_tab(tab))?;
                drop(view);
                done(Value::Null)
            },
            Request::Focus { tab } => hub.focus(tab).map(|_| Some(Value::Null)),
            Request::Navigate { tab, url } => {
                let url = Url::parse(&url).map_err(|e| format!("Bad URL: {e}"))?;
                hub.view(tab)?.load(url);
                done(Value::Null)
            },
            Request::History { tab, delta } => {
                let view = hub.view(tab)?;
                let steps = delta.unsigned_abs() as usize;
                if delta < 0 && view.can_go_back() {
                    view.go_back(steps);
                } else if delta > 0 && view.can_go_forward() {
                    view.go_forward(steps);
                } else {
                    return Err(format!("No page to go {} to.", if delta < 0 { "back" } else { "forward" }));
                }
                done(Value::Null)
            },
            Request::Reload { tab } => {
                hub.view(tab)?.reload();
                done(Value::Null)
            },
            Request::State { tab } => {
                let view = hub.view(tab)?;
                done(json!({
                    "url": view.url().map(|u| u.to_string()).unwrap_or_default(),
                    "title": view.page_title().unwrap_or_default(),
                    "loading": view.load_status() != LoadStatus::Complete,
                    "back": view.can_go_back(),
                    "forward": view.can_go_forward(),
                    "focused": hub.focused.get() == Some(tab),
                    "dialog": hub.dialogs.borrow().contains_key(&tab),
                }))
            },
            Request::Evaluate { tab, script } => {
                hub.view(tab)?;
                hub.after_input(
                    tab,
                    Box::new(move |hub: &Hub| match hub.view(tab) {
                        Ok(view) => view.evaluate_javascript(script, move |result| {
                            let result = result.map(js_to_json).map_err(|e| format!("Script failed: {e:?}"));
                            emit(Output::Reply(Reply::new(id, result)));
                        }),
                        Err(e) => emit(Output::Reply(Reply::new(id, Err(e)))),
                    }),
                );
                Ok(None)
            },
            Request::Mouse { tab, action, x, y, button, modifiers: _ } => {
                hub.send_input(tab, vec![input::mouse(action, input::page_point(x, y), button)])
            },
            Request::Wheel { tab, x, y, dx, dy } => {
                hub.send_input(tab, vec![input::wheel(input::page_point(x, y), dx, dy)])
            },
            Request::Key { tab, key, modifiers } => {
                hub.send_input(tab, input::key_press(input::key(&key)?, input::modifiers(modifiers)))
            },
            Request::InsertText { tab, text } => hub.send_input(tab, input::insert_text(&text)),
            Request::Screenshot { tab } => {
                hub.view(tab)?;
                hub.after_input(
                    tab,
                    Box::new(move |hub: &Hub| match hub.view(tab) {
                        Ok(view) => view.take_screenshot(None, move |result| {
                            let result = result
                                .map_err(|e| format!("Screenshot failed: {e:?}"))
                                .and_then(jpeg_base64)
                                .map(|jpeg| json!({ "jpeg": jpeg }));
                            emit(Output::Reply(Reply::new(id, result)));
                        }),
                        Err(e) => emit(Output::Reply(Reply::new(id, Err(e)))),
                    }),
                );
                Ok(None)
            },
            Request::Dialog { tab, accept, text } => {
                let dialog = hub.dialogs.borrow_mut().remove(&tab).ok_or("No dialog is open.")?;
                match (dialog, accept) {
                    (SimpleDialog::Prompt(mut prompt), true) => {
                        if let Some(text) = text {
                            prompt.set_current_value(&text);
                        }
                        prompt.confirm();
                    },
                    (dialog, true) => dialog.confirm(),
                    (dialog, false) => dialog.dismiss(),
                }
                emit(Output::Event(Event::DialogClosed { tab }));
                done(Value::Null)
            },
            Request::Place { x, y, width, height } => {
                let Some(shown) = &hub.shown else { return done(Value::Null) };
                if width == 0 || height == 0 {
                    shown.window.set_visible(false);
                } else {
                    shown.window.set_outer_position(winit::dpi::PhysicalPosition::new(x, y));
                    let _ = shown.window.request_inner_size(winit::dpi::PhysicalSize::new(width, height));
                    shown.window.set_visible(true);
                }
                done(Value::Null)
            },
            Request::Shutdown => {
                let tabs = std::mem::take(&mut *hub.tabs.borrow_mut());
                drop(tabs);
                self.exit = true;
                done(Value::Null)
            },
        }
    }

    pub fn window_event(&mut self, event: WindowEvent) {
        let Some(shown) = self.hub.shown.clone() else { return };
        let view = self.hub.focused_view();
        let point = WebViewPoint::Device(DevicePoint::new(self.pointer.0 as f32, self.pointer.1 as f32));
        match event {
            WindowEvent::CloseRequested => self.exit = true,
            WindowEvent::RedrawRequested => {
                if let Some(view) = view {
                    view.paint();
                    shown.context.present();
                }
            },
            WindowEvent::Resized(size) => {
                let views: Vec<WebView> = self.hub.tabs.borrow().iter().map(|t| t.view.clone()).collect();
                for view in views {
                    view.resize(size);
                }
            },
            WindowEvent::ModifiersChanged(m) => self.modifiers = input::window_modifiers(m.state()),
            WindowEvent::CursorMoved { position, .. } => {
                self.pointer = (position.x, position.y);
                if let Some(view) = view {
                    let point = WebViewPoint::Device(DevicePoint::new(position.x as f32, position.y as f32));
                    view.notify_input_event(InputEvent::MouseMove(MouseMoveEvent::new(point)));
                }
            },
            WindowEvent::MouseInput { state, button, .. } => {
                if let (Some(view), Some(button)) = (view, input::window_button(button)) {
                    let action = if state.is_pressed() { MouseButtonAction::Down } else { MouseButtonAction::Up };
                    view.notify_input_event(InputEvent::MouseButton(MouseButtonEvent::new(action, button, point)));
                }
            },
            WindowEvent::MouseWheel { delta, .. } => {
                if let Some(view) = view {
                    let (x, y, mode) = match delta {
                        MouseScrollDelta::LineDelta(x, y) => ((x * 76.0) as f64, (y * 76.0) as f64, WheelMode::DeltaLine),
                        MouseScrollDelta::PixelDelta(d) => (d.x, d.y, WheelMode::DeltaPixel),
                    };
                    view.notify_input_event(InputEvent::Wheel(WheelEvent::new(WheelDelta { x, y, z: 0.0, mode }, point)));
                }
            },
            WindowEvent::KeyboardInput { event, .. } => {
                if let (Some(view), Some(event)) = (view, input::window_key(&event, self.modifiers)) {
                    view.notify_input_event(event);
                }
            },
            _ => {},
        }
    }
}

fn js_to_json(value: JSValue) -> Value {
    match value {
        JSValue::Undefined | JSValue::Null => Value::Null,
        JSValue::Boolean(b) => Value::Bool(b),
        JSValue::Number(n) => json!(n),
        JSValue::String(s) => Value::String(s),
        JSValue::Element(_) | JSValue::ShadowRoot(_) | JSValue::Frame(_) | JSValue::Window(_) => Value::Null,
        JSValue::Array(items) => Value::Array(items.into_iter().map(js_to_json).collect()),
        JSValue::Object(map) => Value::Object(map.into_iter().map(|(k, v)| (k, js_to_json(v))).collect::<Map<_, _>>()),
    }
}

/// JPEG at quality 80, as Chrome's screenshots are, so both engines send images of a like size.
fn jpeg_base64(image: RgbaImage) -> Result<String, String> {
    let rgb = image::DynamicImage::ImageRgba8(image).to_rgb8();
    let mut bytes = std::io::Cursor::new(Vec::new());
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 80)
        .encode_image(&rgb)
        .map_err(|e| format!("Could not encode the screenshot: {e}"))?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes.into_inner()))
}
