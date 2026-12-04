//! Key names the agent may press, mapped to what `Input.dispatchKeyEvent` expects.

pub struct Key {
    pub key: String,
    pub code: String,
    pub virtual_code: u32,
    pub modifiers: u32,
    pub text: String,
}

const SPECIAL: &[(&str, u32)] = &[
    ("Enter", 13), ("Tab", 9), ("Backspace", 8), ("Escape", 27), ("Delete", 46), ("Insert", 45), ("ArrowLeft", 37),
    ("ArrowUp", 38), ("ArrowRight", 39), ("ArrowDown", 40), ("Home", 36), ("End", 35), ("PageUp", 33), ("PageDown", 34),
    ("Space", 32), ("F1", 112), ("F2", 113), ("F3", 114), ("F4", 115), ("F5", 116), ("F6", 117), ("F7", 118), ("F8", 119),
    ("F9", 120), ("F10", 121), ("F11", 122), ("F12", 123),
];
const MODIFIERS: &[(&str, u32)] = &[("Alt", 1), ("Control", 2), ("Ctrl", 2), ("Meta", 4), ("Shift", 8)];
/// Character, code, virtual key, needs Shift.
const PUNCTUATION: &[(&str, &str, u32, bool)] = &[
    (" ", "Space", 32, false), ("/", "Slash", 191, false), ("?", "Slash", 191, true), (".", "Period", 190, false),
    (">", "Period", 190, true), (",", "Comma", 188, false), ("<", "Comma", 188, true), ("-", "Minus", 189, false),
    ("_", "Minus", 189, true), ("=", "Equal", 187, false), ("+", "Equal", 187, true), (";", "Semicolon", 186, false),
    (":", "Semicolon", 186, true), ("'", "Quote", 222, false), ("\"", "Quote", 222, true), ("[", "BracketLeft", 219, false),
    ("{", "BracketLeft", 219, true), ("]", "BracketRight", 221, false), ("}", "BracketRight", 221, true),
    ("\\", "Backslash", 220, false), ("|", "Backslash", 220, true), ("`", "Backquote", 192, false),
    ("~", "Backquote", 192, true),
];

pub fn parse(input: &str) -> Result<Key, String> {
    if input.is_empty() || input.chars().count() > 40 {
        return Err("Invalid key.".into());
    }
    let mut parts: Vec<&str> = if input == "+" {
        vec!["+"]
    } else if let Some(head) = input.strip_suffix("++") {
        head.split('+').chain(["+"]).collect()
    } else {
        input.split('+').collect()
    };
    let key = parts.pop().unwrap_or("");
    let mut mask = 0u32;
    for part in parts {
        mask |= MODIFIERS.iter().find(|(n, _)| *n == part).ok_or("Unknown key modifier.")?.1;
    }
    let alnum = key.len() == 1 && key.chars().all(|c| c.is_ascii_alphanumeric());
    let symbol = PUNCTUATION.iter().find(|(c, ..)| *c == key);
    let named = SPECIAL.iter().find(|(n, _)| n.eq_ignore_ascii_case(key));
    if !alnum && symbol.is_none() && named.is_none() {
        return Err(format!("Unsupported key {key}. Use fill to type text."));
    }
    if symbol.is_some_and(|s| s.3) {
        mask |= 8;
    }
    let upper = key.to_uppercase();
    let code = match (symbol, named) {
        (Some(s), _) => s.1.to_owned(),
        (None, _) if alnum => format!("{}{upper}", if key.as_bytes()[0].is_ascii_digit() { "Digit" } else { "Key" }),
        (None, Some(n)) => n.0.to_owned(),
        _ => unreachable!(),
    };
    let value = match named {
        Some(("Space", _)) => " ".to_owned(),
        Some((n, _)) => (*n).to_owned(),
        None if alnum && mask & 8 != 0 => upper.clone(),
        None => key.to_owned(),
    };
    let virtual_code = match (symbol, named) {
        (Some(s), _) => s.2,
        (None, _) if alnum => upper.chars().next().map_or(0, |c| c as u32),
        (None, Some(n)) => n.1,
        _ => 0,
    };
    let text = if matches!(named, Some(("Enter", _))) {
        "\r".to_owned()
    } else if value.chars().count() == 1 {
        value.clone()
    } else {
        String::new()
    };
    Ok(Key { key: value, code, virtual_code, modifiers: mask, text })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn letters_digits_and_names() {
        let a = parse("a").unwrap();
        assert_eq!((a.key.as_str(), a.code.as_str(), a.virtual_code, a.text.as_str()), ("a", "KeyA", 65, "a"));
        let seven = parse("7").unwrap();
        assert_eq!(seven.code, "Digit7");
        let enter = parse("enter").unwrap();
        assert_eq!((enter.key.as_str(), enter.virtual_code, enter.text.as_str()), ("Enter", 13, "\r"));
        assert_eq!(parse("Space").unwrap().key, " ");
    }

    #[test]
    fn modifiers_and_symbols() {
        let k = parse("Control+Shift+a").unwrap();
        assert_eq!((k.modifiers, k.key.as_str()), (10, "A"));
        let plus = parse("Control++").unwrap();
        assert_eq!((plus.modifiers, plus.code.as_str()), (2 | 8, "Equal"));
        assert_eq!(parse("?").unwrap().modifiers, 8);
        assert!(parse("Hyper+a").is_err());
        assert!(parse("ab").is_err());
    }
}
