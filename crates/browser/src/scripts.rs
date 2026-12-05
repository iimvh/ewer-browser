//! Functions that run inside the page. Chrome only runs JavaScript there, so these stay
//! JavaScript. They ship inside the binary and are not files on the user's disk.

macro_rules! script {
    ($name:ident, $file:literal) => {
        pub const $name: &str = include_str!(concat!("../scripts/", $file));
    };
}

script!(VISIBLE_POINT, "visible_point.js");
script!(CENTRE, "centre.js");
script!(PREPARE_TEXT, "prepare_text.js");
script!(VERIFY_TEXT, "verify_text.js");
script!(SET_VALUE, "set_value.js");
script!(CHOOSE_OPTION, "choose_option.js");
script!(VERIFY_OPTION, "verify_option.js");
script!(PAGE_INFO, "page_info.js");
script!(DRAW_POINTER, "draw_pointer.js");
script!(CONTROL_INDICATOR, "control_indicator.js");
script!(REMOVE_OVERLAYS, "remove_overlays.js");
script!(CURSOR_POSITION, "cursor_position.js");
script!(HARVEST, "harvest.js");
script!(LISTENERS, "listeners.js");
script!(SERVO_DOM, "servo_dom.js");
script!(PAGE_WORK, "page_work.js");

/// A document is ready once it has stopped loading and has a root. Servo reports a document that
/// is still being replaced as not loading while it has no root yet.
pub const READY: &str = "()=>document.readyState!=='loading'&&!!document.documentElement";
/// Resolves once the window's scroll position held still for a frame; a hidden tab draws no
/// frames, so a frame there is at most 50 ms.
pub const SCROLL_REST: &str = "async()=>{const w=globalThis.__ewerWork,later=w?.later||setTimeout,draw=w?.draw||requestAnimationFrame;\
const frame=()=>new Promise(r=>{draw(r);later(r,50);});let y=scrollY;\
for(let i=0;i<40;i++){await frame();if(scrollY===y)return;y=scrollY;}}";
pub const SCROLL_ORIGIN: &str = "()=>({x:Math.floor(innerWidth*.52),y:Math.floor(innerHeight*.54)})";
pub const SCROLL_BY: &str = "pixels=>window.scrollBy({top:pixels,behavior:'instant'})";
