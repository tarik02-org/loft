//! The terms of what others wrote in a program, which `cargo about` has written down.

use serde::Deserialize;

use crate::problem::Result;

#[derive(Deserialize)]
struct Noted {
    name: String,
    version: String,
    license: String,
    about: Option<String>,
    texts: Vec<String>,
}

/// All of it as a text. What is the same for several is there once.
pub fn for_people(notices: &str) -> Result<String> {
    let all: Vec<Noted> = serde_json::from_str(notices)?;
    let mut groups: Vec<(&Noted, Vec<&Noted>)> = Vec::new();
    for one in &all {
        match groups
            .iter_mut()
            .find(|(first, _)| !one.texts.is_empty() && first.license == one.license && first.texts == one.texts)
        {
            Some((_, others)) => others.push(one),
            None => groups.push((one, vec![one])),
        }
    }
    let mut text =
        String::from("Loft is under the MIT License: https://github.com/tarik02-org/loft/blob/master/LICENSE\n");
    for (first, those) in groups {
        text += &format!("\n## {}\n\n", first.license);
        for Noted {
            name, version, about, ..
        } in those
        {
            let called = format!("{name} {version}");
            let about = about.as_ref().map(|said| format!(": {said}")).unwrap_or_default();
            text += &format!("- {}{about}\n", called.trim());
        }
        for terms in &first.texts {
            text += &format!("\n{}\n", terms.trim_matches('\n'));
        }
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_what_is_the_same_for_several_once() {
        let notices = r#"[
            {"name": "shells", "version": "1.2.3", "license": "MIT", "about": "https://shells.test", "texts": ["Take them.\n"]},
            {"name": "tide", "version": "", "license": "ISC", "about": "Of the sea", "texts": []},
            {"name": "pearls", "version": "2.0.0", "license": "MIT", "texts": ["Take them.\n"]}
        ]"#;
        let text = for_people(notices).unwrap_or_default();
        assert!(text.ends_with(
            "\n## MIT\n\n- shells 1.2.3: https://shells.test\n- pearls 2.0.0\n\nTake them.\n\n## ISC\n\n- tide: Of the sea\n"
        ));
    }
}
