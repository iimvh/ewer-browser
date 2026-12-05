//! `ewer-servo`: Servo in a window with tabs, driven by the Ewer host over stdio.
//!
//! The main thread owns the event loop and every Servo object. A reader thread parses requests
//! from standard input and hands them to the main thread through the event loop proxy, which also
//! wakes Servo. Only the main thread writes protocol lines, to the standard output the process
//! started with; anything else printed to standard output goes to standard error.
//!
//! `--headless` opens no window: each tab then renders into its own software context.

mod browser;
mod input;
mod profile;

use browser::Browser;
use ewer_servo_protocol::{Envelope, Event, Output, Reply};
use serde_json::Value;
use std::{
    io::{BufRead, Write},
    thread,
};

use winit::{
    application::ApplicationHandler,
    event::WindowEvent,
    event_loop::{ActiveEventLoop, EventLoop, EventLoopProxy},
    window::WindowId,
};

pub enum UserEvent {
    /// Servo has work to do.
    Wake,
    Request(Envelope),
    /// A line with an id that did not parse as a request.
    Rejected(u64, String),
    /// The host closed standard input: it has gone, so the process exits.
    InputClosed,
}

thread_local! {
    /// The protocol channel: the standard output the process started with.
    static PROTOCOL: std::cell::RefCell<Option<std::fs::File>> = const { std::cell::RefCell::new(None) };
}

/// Write one line of output. Only the main thread has the channel, so lines never interleave.
pub fn emit(out: Output) {
    PROTOCOL.with_borrow_mut(|channel| {
        if let Some(channel) = channel {
            let mut line = serde_json::to_vec(&out).unwrap_or_default();
            line.push(b'\n');
            let _ = channel.write_all(&line);
            let _ = channel.flush();
        }
    });
}

/// Keep the original standard output for the protocol and point the process's standard output at
/// standard error, so that libraries printing to it (surfman does) end up in the log.
#[cfg(windows)]
fn take_stdout() -> std::fs::File {
    use std::os::windows::io::{FromRawHandle, RawHandle};
    extern "system" {
        fn GetStdHandle(which: u32) -> RawHandle;
        fn SetStdHandle(which: u32, handle: RawHandle) -> i32;
    }
    const STD_OUTPUT: u32 = -11i32 as u32;
    const STD_ERROR: u32 = -12i32 as u32;
    // SAFETY: called once at start, before any other thread runs; the output handle is owned by
    // the returned file from here on and no longer reachable as the standard output.
    unsafe {
        let out = GetStdHandle(STD_OUTPUT);
        SetStdHandle(STD_OUTPUT, GetStdHandle(STD_ERROR));
        std::fs::File::from_raw_handle(out)
    }
}

#[cfg(unix)]
fn take_stdout() -> std::fs::File {
    use std::os::unix::io::FromRawFd;
    extern "C" {
        fn dup(fd: i32) -> i32;
        fn dup2(from: i32, to: i32) -> i32;
    }
    // SAFETY: called once at start, before any other thread runs; the duplicate is owned by the
    // returned file.
    unsafe {
        let out = dup(1);
        assert!(out >= 0, "standard output is open");
        dup2(2, 1);
        std::fs::File::from_raw_fd(out)
    }
}

/// Windows treats a process without a window in front as background work and, after a few seconds,
/// runs it slowly (EcoQoS): on a CPU with efficiency cores, scripts ran three to four times slower.
/// This process does the user's browsing, so it asks to run at full speed.
#[cfg(windows)]
fn run_at_full_speed() {
    use std::os::windows::io::RawHandle;
    #[repr(C)]
    struct PowerThrottling {
        version: u32,
        control_mask: u32,
        state_mask: u32,
    }
    extern "system" {
        fn GetCurrentProcess() -> RawHandle;
        fn SetProcessInformation(process: RawHandle, class: i32, information: *const PowerThrottling, size: u32) -> i32;
    }
    const PROCESS_POWER_THROTTLING: i32 = 4;
    const EXECUTION_SPEED: u32 = 1;
    let state = PowerThrottling { version: 1, control_mask: EXECUTION_SPEED, state_mask: 0 };
    // SAFETY: the pseudo-handle of this process and a correctly sized structure that outlives the call.
    let done = unsafe {
        SetProcessInformation(GetCurrentProcess(), PROCESS_POWER_THROTTLING, &state, std::mem::size_of::<PowerThrottling>() as u32)
    };
    if done == 0 {
        eprintln!("ewer-servo: could not opt out of power throttling");
    }
}

#[cfg(not(windows))]
fn run_at_full_speed() {}

fn main() {
    run_at_full_speed();
    let channel = take_stdout();
    PROTOCOL.with_borrow_mut(|c| *c = Some(channel));
    rustls::crypto::aws_lc_rs::default_provider()
        .install_default()
        .expect("the TLS crypto provider is installed once");
    let args: Vec<String> = std::env::args().collect();
    let headless = args.iter().any(|a| a == "--headless");
    // Where logins and site data live; without it nothing is kept between runs.
    let profile = args.iter().position(|a| a == "--profile").and_then(|i| args.get(i + 1)).map(std::path::PathBuf::from);
    // The window handle of a program that shows this window inside its own, for example Ewer.
    let parent = args.iter().position(|a| a == "--parent").and_then(|i| args.get(i + 1)).and_then(|h| h.parse::<isize>().ok());
    let event_loop = EventLoop::<UserEvent>::with_user_event().build().expect("event loop");
    let proxy = event_loop.create_proxy();
    read_requests(proxy.clone());
    let mut app = App { proxy, headless, profile, parent, browser: None };
    if let Err(e) = event_loop.run_app(&mut app) {
        eprintln!("ewer-servo: {e}");
        std::process::exit(1);
    }
}

fn read_requests(proxy: EventLoopProxy<UserEvent>) {
    thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            if line.trim().is_empty() {
                continue;
            }
            match serde_json::from_str::<Envelope>(&line) {
                Ok(envelope) => {
                    if proxy.send_event(UserEvent::Request(envelope)).is_err() {
                        return;
                    }
                },
                // A line without a readable id cannot be answered, so it is only logged.
                Err(e) => match serde_json::from_str::<Value>(&line).ok().and_then(|v| v["id"].as_u64()) {
                    Some(id) => {
                        if proxy.send_event(UserEvent::Rejected(id, format!("Bad request: {e}"))).is_err() {
                            return;
                        }
                    },
                    None => eprintln!("ewer-servo: ignored a line that is not a request: {e}"),
                },
            }
        }
        let _ = proxy.send_event(UserEvent::InputClosed);
    });
}

struct App {
    proxy: EventLoopProxy<UserEvent>,
    headless: bool,
    profile: Option<std::path::PathBuf>,
    parent: Option<isize>,
    browser: Option<Browser>,
}

impl ApplicationHandler<UserEvent> for App {
    fn resumed(&mut self, event_loop: &ActiveEventLoop) {
        if self.browser.is_none() {
            match Browser::new(event_loop, self.proxy.clone(), self.headless, self.profile.clone(), self.parent) {
                Ok(browser) => {
                    self.browser = Some(browser);
                    emit(Output::Event(Event::Ready { version: env!("CARGO_PKG_VERSION").into() }));
                },
                Err(e) => {
                    eprintln!("ewer-servo: {e}");
                    event_loop.exit();
                },
            }
        }
    }

    fn user_event(&mut self, event_loop: &ActiveEventLoop, event: UserEvent) {
        let Some(browser) = &mut self.browser else { return };
        match event {
            UserEvent::Wake => {},
            UserEvent::Request(envelope) => browser.handle(envelope),
            UserEvent::Rejected(id, error) => emit(Output::Reply(Reply::new(id, Err(error)))),
            UserEvent::InputClosed => browser.exit = true,
        }
        browser.spin();
        if browser.exit {
            event_loop.exit();
        }
    }

    fn window_event(&mut self, event_loop: &ActiveEventLoop, _: WindowId, event: WindowEvent) {
        let Some(browser) = &mut self.browser else { return };
        browser.window_event(event);
        browser.spin();
        if browser.exit {
            event_loop.exit();
        }
    }
}
