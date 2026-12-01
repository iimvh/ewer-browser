use std::any::Any;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

pub type Service = Arc<dyn Any + Send + Sync>;
type Cleanup = Box<dyn FnOnce() + Send>;

/// A component declares its dependencies and services before it starts.
pub trait Component: Send {
    fn name(&self) -> &'static str;
    fn requires(&self) -> &'static [&'static str] {
        &[]
    }
    fn provides(&self) -> &'static [&'static str] {
        &[]
    }
    fn start(&mut self, context: &Context<'_>, scope: &mut Scope) -> Result<(), String>;
}

/// A read-only view of services already committed by active components.
pub struct Context<'a> {
    services: &'a HashMap<&'static str, Service>,
}

impl Context<'_> {
    pub fn get<T: Any + Send + Sync>(&self, name: &str) -> Option<Arc<T>> {
        self.services.get(name)?.clone().downcast::<T>().ok()
    }
}

/// Effects and services created during one activation. Failed starts are rolled back.
#[derive(Default)]
pub struct Scope {
    services: HashMap<&'static str, Service>,
    cleanup: Vec<Cleanup>,
}

impl Scope {
    pub fn provide<T: Any + Send + Sync>(
        &mut self,
        name: &'static str,
        value: T,
    ) -> Result<(), String> {
        if self.services.contains_key(name) {
            return Err(format!("service {name} provided twice"));
        }
        self.services.insert(name, Arc::new(value));
        Ok(())
    }

    pub fn on_dispose(&mut self, cleanup: impl FnOnce() + Send + 'static) {
        self.cleanup.push(Box::new(cleanup));
    }

    fn dispose(mut self) {
        while let Some(cleanup) = self.cleanup.pop() {
            cleanup();
        }
    }
}

struct Entry {
    component: Box<dyn Component>,
    scope: Option<Scope>,
}

/// Single-owner synchronous kernel. Calls to install/remove must be serialized by the caller.
#[derive(Default)]
pub struct Kernel {
    entries: Vec<Entry>,
    services: HashMap<&'static str, Service>,
    activation_order: Vec<&'static str>,
}

impl Kernel {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn install(&mut self, component: impl Component + 'static) -> Result<(), String> {
        let name = component.name();
        if self
            .entries
            .iter()
            .any(|entry| entry.component.name() == name)
        {
            return Err(format!("component {name} already installed"));
        }
        let provides = component.provides();
        let mut unique = HashSet::new();
        for service in provides {
            if !unique.insert(*service)
                || self
                    .entries
                    .iter()
                    .any(|entry| entry.component.provides().contains(service))
            {
                return Err(format!("service {service} already declared"));
            }
        }
        self.entries.push(Entry {
            component: Box::new(component),
            scope: None,
        });
        self.reconcile()
    }

    pub fn remove(&mut self, name: &str) -> Result<(), String> {
        if !self
            .entries
            .iter()
            .any(|entry| entry.component.name() == name)
        {
            return Err(format!("component {name} not installed"));
        }
        let mut affected: HashSet<&str> = HashSet::from([name]);
        loop {
            let removed_services: HashSet<&str> = self
                .entries
                .iter()
                .filter(|entry| affected.contains(entry.component.name()))
                .flat_map(|entry| entry.component.provides().iter().copied())
                .collect();
            let before = affected.len();
            for entry in &self.entries {
                if entry
                    .component
                    .requires()
                    .iter()
                    .any(|service| removed_services.contains(service))
                {
                    affected.insert(entry.component.name());
                }
            }
            if before == affected.len() {
                break;
            }
        }
        let stop: Vec<_> = self
            .activation_order
            .iter()
            .rev()
            .copied()
            .filter(|item| affected.contains(item))
            .collect();
        for component in stop {
            self.stop(component);
        }
        self.entries.retain(|entry| entry.component.name() != name);
        self.reconcile()
    }

    pub fn is_active(&self, name: &str) -> bool {
        self.entries
            .iter()
            .any(|entry| entry.component.name() == name && entry.scope.is_some())
    }

    pub fn get<T: Any + Send + Sync>(&self, name: &str) -> Option<Arc<T>> {
        Context {
            services: &self.services,
        }
        .get(name)
    }

    fn reconcile(&mut self) -> Result<(), String> {
        loop {
            let ready = self.entries.iter().position(|entry| {
                entry.scope.is_none()
                    && entry
                        .component
                        .requires()
                        .iter()
                        .all(|name| self.services.contains_key(name))
            });
            let Some(index) = ready else {
                return Ok(());
            };
            let entry = &mut self.entries[index];
            let mut scope = Scope::default();
            if let Err(error) = entry.component.start(
                &Context {
                    services: &self.services,
                },
                &mut scope,
            ) {
                scope.dispose();
                return Err(format!(
                    "component {} failed: {error}",
                    entry.component.name()
                ));
            }
            let expected: HashSet<_> = entry.component.provides().iter().copied().collect();
            let actual: HashSet<_> = scope.services.keys().copied().collect();
            if expected != actual {
                scope.dispose();
                return Err(format!(
                    "component {} provided unexpected services",
                    entry.component.name()
                ));
            }
            for (name, value) in &scope.services {
                self.services.insert(name, value.clone());
            }
            self.activation_order.push(entry.component.name());
            entry.scope = Some(scope);
        }
    }

    fn stop(&mut self, name: &str) {
        let entry = self
            .entries
            .iter_mut()
            .find(|entry| entry.component.name() == name)
            .expect("active component exists");
        if let Some(scope) = entry.scope.take() {
            for service in entry.component.provides() {
                self.services.remove(service);
            }
            scope.dispose();
        }
        self.activation_order.retain(|item| *item != name);
    }
}

impl Drop for Kernel {
    fn drop(&mut self) {
        while let Some(name) = self.activation_order.last().copied() {
            self.stop(name);
        }
    }
}
