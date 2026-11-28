use browser_kernel::{Component, Context, Kernel, Scope};
use std::sync::{Arc, Mutex};

type Log = Arc<Mutex<Vec<&'static str>>>;

struct Browser {
    log: Log,
    endpoint: &'static str,
}
impl Component for Browser {
    fn name(&self) -> &'static str {
        "browser"
    }
    fn provides(&self) -> &'static [&'static str] {
        &["browser"]
    }
    fn start(&mut self, _: &Context<'_>, scope: &mut Scope) -> Result<(), String> {
        self.log.lock().unwrap().push("browser:start");
        scope.provide("browser", self.endpoint.to_string())?;
        let log = self.log.clone();
        scope.on_dispose(move || log.lock().unwrap().push("browser:stop"));
        Ok(())
    }
}

struct Cursor(Log);
impl Component for Cursor {
    fn name(&self) -> &'static str {
        "cursor"
    }
    fn requires(&self) -> &'static [&'static str] {
        &["browser"]
    }
    fn start(&mut self, context: &Context<'_>, scope: &mut Scope) -> Result<(), String> {
        assert!(context.get::<String>("browser").is_some());
        self.0.lock().unwrap().push("cursor:start");
        let log = self.0.clone();
        scope.on_dispose(move || log.lock().unwrap().push("cursor:stop"));
        Ok(())
    }
}

struct Broken(Log);
impl Component for Broken {
    fn name(&self) -> &'static str {
        "broken"
    }
    fn provides(&self) -> &'static [&'static str] {
        &["bad"]
    }
    fn start(&mut self, _: &Context<'_>, scope: &mut Scope) -> Result<(), String> {
        scope.provide("bad", 1_u32)?;
        let log = self.0.clone();
        scope.on_dispose(move || log.lock().unwrap().push("broken:rollback"));
        Err("failed on purpose".into())
    }
}

#[test]
fn dependency_waits_stops_before_provider_and_restarts() {
    let log = Log::default();
    let mut kernel = Kernel::new();
    kernel.install(Cursor(log.clone())).unwrap();
    assert!(!kernel.is_active("cursor"));
    kernel
        .install(Browser {
            log: log.clone(),
            endpoint: "first",
        })
        .unwrap();
    assert_eq!(kernel.get::<String>("browser").unwrap().as_str(), "first");
    assert!(kernel.is_active("cursor"));
    kernel.remove("browser").unwrap();
    assert!(!kernel.is_active("cursor"));
    assert!(kernel.get::<String>("browser").is_none());
    kernel
        .install(Browser {
            log: log.clone(),
            endpoint: "second",
        })
        .unwrap();
    assert_eq!(kernel.get::<String>("browser").unwrap().as_str(), "second");
    drop(kernel);
    assert_eq!(
        *log.lock().unwrap(),
        [
            "browser:start",
            "cursor:start",
            "cursor:stop",
            "browser:stop",
            "browser:start",
            "cursor:start",
            "cursor:stop",
            "browser:stop"
        ]
    );
}

#[test]
fn failed_start_rolls_back_effects_and_service() {
    let log = Log::default();
    let mut kernel = Kernel::new();
    assert!(kernel.install(Broken(log.clone())).is_err());
    assert!(kernel.get::<u32>("bad").is_none());
    assert!(!kernel.is_active("broken"));
    assert_eq!(*log.lock().unwrap(), ["broken:rollback"]);
    kernel.remove("broken").unwrap();
}

#[test]
fn rejects_two_providers_for_same_service() {
    let mut kernel = Kernel::new();
    kernel
        .install(Browser {
            log: Log::default(),
            endpoint: "one",
        })
        .unwrap();
    struct Other;
    impl Component for Other {
        fn name(&self) -> &'static str {
            "other"
        }
        fn provides(&self) -> &'static [&'static str] {
            &["browser"]
        }
        fn start(&mut self, _: &Context<'_>, _: &mut Scope) -> Result<(), String> {
            Ok(())
        }
    }
    assert!(kernel.install(Other).is_err());
    assert_eq!(kernel.get::<String>("browser").unwrap().as_str(), "one");
}

#[test]
fn unrelated_component_keeps_running_when_provider_is_removed() {
    struct Independent(Log);
    impl Component for Independent {
        fn name(&self) -> &'static str {
            "independent"
        }
        fn start(&mut self, _: &Context<'_>, scope: &mut Scope) -> Result<(), String> {
            self.0.lock().unwrap().push("independent:start");
            let log = self.0.clone();
            scope.on_dispose(move || log.lock().unwrap().push("independent:stop"));
            Ok(())
        }
    }
    let log = Log::default();
    let mut kernel = Kernel::new();
    kernel.install(Independent(log.clone())).unwrap();
    kernel
        .install(Browser {
            log: log.clone(),
            endpoint: "one",
        })
        .unwrap();
    kernel.remove("browser").unwrap();
    assert!(kernel.is_active("independent"));
    assert_eq!(
        *log.lock().unwrap(),
        ["independent:start", "browser:start", "browser:stop"]
    );
    drop(kernel);
    assert_eq!(log.lock().unwrap().last(), Some(&"independent:stop"));
}
