//! Turning protocol requests and window events into Servo input events.

use ewer_servo_protocol as wire;
use servo::{
    Code, CompositionEvent, CompositionState, ImeEvent, InputEvent, Key, KeyState, KeyboardEvent,
    Location, Modifiers, MouseButton, MouseButtonAction, MouseButtonEvent, MouseMoveEvent, NamedKey,
    WebViewPoint, WheelDelta, WheelEvent, WheelMode,
};
use std::str::FromStr;

type CssPoint = euclid::Point2D<f32, servo::CSSPixel>;

pub fn page_point(x: f64, y: f64) -> WebViewPoint {
    WebViewPoint::Page(CssPoint::new(x as f32, y as f32))
}

pub fn button(b: wire::Button) -> MouseButton {
    match b {
        wire::Button::Left => MouseButton::Primary,
        wire::Button::Middle => MouseButton::Auxiliary,
        wire::Button::Right => MouseButton::Secondary,
    }
}

pub fn mouse(action: wire::MouseAction, point: WebViewPoint, b: wire::Button) -> InputEvent {
    match action {
        wire::MouseAction::Move => InputEvent::MouseMove(MouseMoveEvent::new(point)),
        wire::MouseAction::Down => {
            InputEvent::MouseButton(MouseButtonEvent::new(MouseButtonAction::Down, button(b), point))
        },
        wire::MouseAction::Up => {
            InputEvent::MouseButton(MouseButtonEvent::new(MouseButtonAction::Up, button(b), point))
        },
    }
}

pub fn wheel(point: WebViewPoint, dx: f64, dy: f64) -> InputEvent {
    InputEvent::Wheel(WheelEvent::new(WheelDelta { x: dx, y: dy, z: 0.0, mode: WheelMode::DeltaPixel }, point))
}

pub fn modifiers(m: wire::Modifiers) -> Modifiers {
    let mut out = Modifiers::empty();
    out.set(Modifiers::ALT, m.alt);
    out.set(Modifiers::CONTROL, m.ctrl);
    out.set(Modifiers::META, m.meta);
    out.set(Modifiers::SHIFT, m.shift);
    out
}

/// A DOM key value such as `Enter`, `ArrowDown` or `a`.
pub fn key(value: &str) -> Result<Key, String> {
    Key::from_str(value).map_err(|_| format!("Unknown key {value:?}."))
}

/// The press and release of one key.
pub fn key_press(key: Key, modifiers: Modifiers) -> [InputEvent; 2] {
    let event = |state| {
        InputEvent::Keyboard(KeyboardEvent::new_without_event(
            state,
            key.clone(),
            Code::Unidentified,
            Location::Standard,
            modifiers,
            false,
            false,
        ))
    };
    [event(KeyState::Down), event(KeyState::Up)]
}

/// Text committed as an input method commits it: Servo applies text only inside a whole
/// composition, start, update and end.
pub fn insert_text(text: &str) -> [InputEvent; 3] {
    let event = |state, data: &str| InputEvent::Ime(ImeEvent::Composition(CompositionEvent { state, data: data.to_owned() }));
    [event(CompositionState::Start, ""), event(CompositionState::Update, text), event(CompositionState::End, text)]
}

/// A key from the window, by its logical value. Names that Servo does not know are dropped.
pub fn window_key(event: &winit::event::KeyEvent, modifiers: Modifiers) -> Option<InputEvent> {
    use winit::keyboard::Key as WKey;
    let key = match &event.logical_key {
        WKey::Character(s) => Key::Character(s.to_string()),
        // winit names its keys after the DOM key values, so the debug name parses.
        WKey::Named(named) => Key::Named(NamedKey::from_str(&format!("{named:?}")).ok()?),
        _ => return None,
    };
    let state = if event.state.is_pressed() { KeyState::Down } else { KeyState::Up };
    Some(InputEvent::Keyboard(KeyboardEvent::new_without_event(
        state,
        key,
        Code::Unidentified,
        Location::Standard,
        modifiers,
        event.repeat,
        false,
    )))
}

pub fn window_modifiers(state: winit::keyboard::ModifiersState) -> Modifiers {
    let mut out = Modifiers::empty();
    out.set(Modifiers::ALT, state.alt_key());
    out.set(Modifiers::CONTROL, state.control_key());
    out.set(Modifiers::META, state.super_key());
    out.set(Modifiers::SHIFT, state.shift_key());
    out
}

pub fn window_button(b: winit::event::MouseButton) -> Option<MouseButton> {
    match b {
        winit::event::MouseButton::Left => Some(MouseButton::Primary),
        winit::event::MouseButton::Middle => Some(MouseButton::Auxiliary),
        winit::event::MouseButton::Right => Some(MouseButton::Secondary),
        _ => None,
    }
}
