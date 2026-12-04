//! The menu that opens when a message starts with `/`.

use super::{library::Skill, model::Agent};

#[derive(Clone, Debug, PartialEq)]
pub struct Suggestion {
    pub value: String,
    pub description: String,
    /// Choosing it only completes the text, so the user can add an argument. Otherwise it is sent.
    pub complete: bool,
}

fn entry(value: &str, description: &str, complete: bool) -> Suggestion {
    Suggestion { value: value.to_owned(), description: description.to_owned(), complete }
}

/// What the user can type next. `model` is the one in use and `skills` are the ones `/` offers.
pub fn suggestions(agent: &Agent, model: &str, input: &str, skills: &[Skill]) -> Vec<Suggestion> {
    let value = input.trim_start().to_lowercase();
    let levels: Vec<String> = agent.models.iter().find(|m| m.id == model).map(|m| m.efforts.clone()).unwrap_or_default();
    let Some(rest) = value.strip_prefix('/') else { return Vec::new() };
    // `/model ` and `/effort ` are followed by the choices for their argument.
    for name in ["model", "effort"] {
        let Some(after) = rest.strip_prefix(name) else { continue };
        let prefix = after.trim_start_matches([' ', '\t']);
        if prefix.len() == after.len() {
            continue;
        }
        if prefix.contains(char::is_whitespace) {
            return Vec::new();
        }
        let choices: Vec<String> = if name == "model" {
            agent.models.iter().map(|m| m.id.clone()).collect()
        } else if agent.name != "codex" && !levels.is_empty() {
            std::iter::once("default".to_owned()).chain(levels.iter().cloned()).collect()
        } else {
            Vec::new()
        };
        return choices
            .into_iter()
            .filter(|c| c.to_lowercase().starts_with(prefix))
            .map(|c| entry(&format!("/{name} {c}"), if name == "model" && c == model { "In use" } else { "" }, false))
            .collect();
    }
    if !rest.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')) {
        return Vec::new();
    }
    let mut offered = Vec::new();
    if !agent.models.is_empty() {
        offered.push(entry("/model", "Change model", true));
    }
    if agent.name != "codex" && !levels.is_empty() {
        offered.push(entry("/effort", "Change reasoning effort", true));
    }
    match agent.name.as_str() {
        "claude" => {
            if agent.available && agent.commands.iter().any(|c| c == "compact") {
                offered.push(entry("/compact", "Compact the Claude session context", false));
            }
            offered.push(entry("/clear", "Start a new Claude chat", false));
        }
        "codex" => {
            offered.push(entry("/status", "Show the Codex session settings", false));
            offered.push(entry("/new", "Start a new Codex chat", false));
        }
        "cursor" => {
            offered.push(entry("/new", "Start a new Cursor chat", false));
            offered.push(entry("/resume", "Open a saved chat", false));
            offered.push(entry("/mcp", "Turn Cursor’s MCP servers on or off", false));
        }
        _ => {}
    }
    // A skill is only inserted, so the user can add what it should work on.
    offered.extend(skills.iter().map(|s| entry(&format!("/{}", s.name), &s.description, true)));
    let mut found: Vec<Suggestion> = offered.into_iter().filter(|i| i.value.to_lowercase().starts_with(&value)).collect();
    // Enter takes the first entry, so a name typed in full comes before longer ones.
    found.sort_by_key(|i| i.value.to_lowercase() != value);
    found
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app::model::ModelInfo;

    fn agent(name: &str) -> Agent {
        Agent {
            name: name.into(),
            label: name.into(),
            available: true,
            models: vec![
                ModelInfo { id: "haiku".into(), efforts: vec!["low".into(), "high".into()] },
                ModelInfo { id: "opus".into(), efforts: vec![] },
            ],
            commands: vec!["compact".into()],
            ..Agent::default()
        }
    }

    fn skill(name: &str) -> Skill {
        Skill { id: format!("global:{name}"), scope: "global".into(), name: name.into(), description: "does it".into(), path: String::new() }
    }

    fn values(list: &[Suggestion]) -> Vec<&str> {
        list.iter().map(|s| s.value.as_str()).collect()
    }

    #[test]
    fn a_bare_slash_offers_commands_then_skills() {
        let list = suggestions(&agent("claude"), "haiku", "/", &[skill("review")]);
        assert_eq!(values(&list), ["/model", "/effort", "/compact", "/clear", "/review"]);
        assert!(list[0].complete && !list[2].complete && list[4].complete);
        assert_eq!(values(&suggestions(&agent("cursor"), "haiku", "/", &[])), ["/model", "/effort", "/new", "/resume", "/mcp"]);
        assert!(suggestions(&agent("claude"), "haiku", "hello", &[]).is_empty());
    }

    #[test]
    fn typing_narrows_and_a_full_name_comes_first() {
        let skills = [skill("clear-cache"), skill("clearer")];
        let list = suggestions(&agent("claude"), "haiku", "/clear", &skills);
        let exact = suggestions(&agent("claude"), "haiku", "/clearer", &skills);
        assert_eq!(values(&exact), ["/clearer"]);
        assert_eq!(values(&list), ["/clear", "/clear-cache", "/clearer"]);
        assert!(suggestions(&agent("claude"), "haiku", "/zzz", &[]).is_empty());
    }

    #[test]
    fn arguments_offer_the_choices_of_the_command() {
        let models = suggestions(&agent("claude"), "haiku", "/model o", &[]);
        assert_eq!(values(&models), ["/model opus"]);
        let all = suggestions(&agent("claude"), "haiku", "/model ", &[]);
        assert_eq!(all[0].description, "In use");
        let efforts = suggestions(&agent("claude"), "haiku", "/effort ", &[]);
        assert_eq!(values(&efforts), ["/effort default", "/effort low", "/effort high"]);
        assert!(suggestions(&agent("codex"), "haiku", "/effort ", &[]).is_empty());
        assert!(suggestions(&agent("claude"), "haiku", "/model haiku now", &[]).is_empty());
    }
}
