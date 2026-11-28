use browser_kernel::{Component, Context, Kernel, Scope};

struct Browser;
impl Component for Browser {
    fn name(&self) -> &'static str {
        "browser"
    }
    fn provides(&self) -> &'static [&'static str] {
        &["browser"]
    }
    fn start(&mut self, _: &Context<'_>, scope: &mut Scope) -> Result<(), String> {
        println!("browser started");
        scope.provide("browser", String::from("Chrome session"))?;
        scope.on_dispose(|| println!("browser stopped"));
        Ok(())
    }
}

struct Cursor;
impl Component for Cursor {
    fn name(&self) -> &'static str {
        "cursor"
    }
    fn requires(&self) -> &'static [&'static str] {
        &["browser"]
    }
    fn start(&mut self, ctx: &Context<'_>, scope: &mut Scope) -> Result<(), String> {
        let browser = ctx
            .get::<String>("browser")
            .ok_or("browser type mismatch")?;
        println!("cursor started with {browser}");
        scope.on_dispose(|| println!("cursor stopped"));
        Ok(())
    }
}

fn main() -> Result<(), String> {
    let mut kernel = Kernel::new();
    kernel.install(Cursor)?;
    println!("cursor waits: {}", !kernel.is_active("cursor"));
    kernel.install(Browser)?;
    kernel.remove("browser")?;
    kernel.install(Browser)?;
    Ok(())
}
