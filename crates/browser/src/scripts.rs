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
script!(MUTATION_AGE, "mutation_age.js");
script!(HARVEST, "harvest.js");
script!(LISTENERS, "listeners.js");
script!(SERVO_DOM, "servo_dom.js");

pub const READY: &str = "()=>document.readyState!=='loading'";
pub const LOAD_STATE: &str =
    "()=>({ready:document.readyState!=='loading',age:globalThis.__ewerMutations?performance.now()-globalThis.__ewerMutations.last:-1})";
pub const SCROLL_Y: &str = "()=>scrollY";
pub const SCROLL_ORIGIN: &str = "()=>({x:Math.floor(innerWidth*.52),y:Math.floor(innerHeight*.54)})";
pub const SCROLL_BY: &str = "pixels=>window.scrollBy({top:pixels,behavior:'instant'})";
