//! Windows treats a process without a window in front as background work and, after a few
//! seconds, runs it slowly (EcoQoS). On a CPU with efficiency cores the browser engine ran three to
//! four times slower. The app drives the browser for the user while another window is in front,
//! and the command line modes have no window at all, so it asks to run at full speed.

#[cfg(windows)]
pub fn run_at_full_speed() {
    use windows::Win32::System::Threading::{
        GetCurrentProcess, ProcessPowerThrottling, SetProcessInformation, PROCESS_POWER_THROTTLING_CURRENT_VERSION,
        PROCESS_POWER_THROTTLING_EXECUTION_SPEED, PROCESS_POWER_THROTTLING_STATE,
    };
    let state = PROCESS_POWER_THROTTLING_STATE {
        Version: PROCESS_POWER_THROTTLING_CURRENT_VERSION,
        ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED,
        StateMask: 0,
    };
    // SAFETY: the pseudo-handle of this process and a correctly sized structure that outlives the call.
    let _ = unsafe {
        SetProcessInformation(
            GetCurrentProcess(),
            ProcessPowerThrottling,
            std::ptr::from_ref(&state).cast(),
            std::mem::size_of::<PROCESS_POWER_THROTTLING_STATE>() as u32,
        )
    };
}

#[cfg(not(windows))]
pub fn run_at_full_speed() {}
