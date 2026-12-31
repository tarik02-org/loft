//! How it looks to a person at a terminal, in the 16 colors that every theme has. In a pipe, with `NO_COLOR` or on a
//! dumb terminal it is the plain text: no color, and no sign or empty line that is only there for the eye.

use anstream::{AutoStream, ColorChoice};
use clap::builder::styling::{AnsiColor, Style, Styles};

const HEADING: Style = AnsiColor::Green.on_default().bold();
const COMMAND: Style = AnsiColor::Cyan.on_default().bold();
const GOOD: Style = AnsiColor::Green.on_default();
const UNSURE: Style = AnsiColor::Yellow.on_default();
const WRONG: Style = AnsiColor::Red.on_default().bold();
const STRONG: Style = Style::new().bold();
const QUIET: Style = Style::new().dimmed();

/// Of the help, and of what is said to a wrong word.
pub const HELP: Styles = Styles::styled()
    .header(HEADING)
    .usage(HEADING)
    .literal(COMMAND)
    .placeholder(AnsiColor::Cyan.on_default())
    .error(WRONG)
    .valid(COMMAND)
    .invalid(UNSURE);

/// How something does, for the dot before it.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Standing {
    Good,
    /// It is paused or away, and may be back by itself.
    Unsure,
    Wrong,
    /// Nobody has set it up.
    None,
}

#[derive(Clone, Copy)]
pub struct Look {
    is_seen: bool,
}

impl Look {
    pub fn of_output() -> Self {
        Self::by(AutoStream::choice(&std::io::stdout()))
    }

    pub fn of_problems() -> Self {
        Self::by(AutoStream::choice(&std::io::stderr()))
    }

    fn by(choice: ColorChoice) -> Self {
        Self {
            is_seen: choice != ColorChoice::Never,
        }
    }

    fn worn(self, style: Style, text: &str) -> String {
        if self.is_seen {
            format!("{style}{text}{style:#}")
        } else {
            text.into()
        }
    }

    pub fn heading(self, text: &str) -> String {
        self.worn(HEADING, text)
    }

    /// One to type.
    pub fn command(self, text: &str) -> String {
        self.worn(COMMAND, text)
    }

    /// A name, or a code that a person compares.
    pub fn strong(self, text: &str) -> String {
        self.worn(STRONG, text)
    }

    pub fn quiet(self, text: &str) -> String {
        self.worn(QUIET, text)
    }

    pub fn unsure(self, text: &str) -> String {
        self.worn(UNSURE, text)
    }

    /// Words that end with a command to type, as in "Sign in with: loft login".
    pub fn leading(self, text: &str) -> String {
        match text.split_once(": loft ") {
            Some((words, rest)) => {
                let (rest, more) = rest
                    .split_once('\n')
                    .map_or((rest, None), |(rest, more)| (rest, Some(more)));
                let more = more.map(|more| format!("\n{more}")).unwrap_or_default();
                format!("{words}: {}{more}", self.command(&format!("loft {rest}")))
            }
            None => text.into(),
        }
    }

    pub fn dotted(self, standing: Standing, text: &str) -> String {
        let (style, dot) = match standing {
            Standing::Good => (GOOD, "●"),
            Standing::Unsure => (UNSURE, "●"),
            Standing::Wrong => (WRONG, "●"),
            Standing::None => (QUIET, "○"),
        };
        self.signed(style, dot, text)
    }

    /// Something that was asked for is done.
    pub fn done(self, text: &str) -> String {
        self.signed(GOOD, "✓", text)
    }

    /// Something did not go well.
    pub fn problem(self, text: &str) -> String {
        self.signed(WRONG, "error:", &self.leading(text))
    }

    fn signed(self, style: Style, sign: &str, text: &str) -> String {
        if self.is_seen {
            format!("{} {text}", self.worn(style, sign))
        } else {
            text.into()
        }
    }

    /// What belongs together stands together.
    pub fn grouped(self, groups: &[Vec<String>]) -> String {
        let between = if self.is_seen { "\n\n" } else { "\n" };
        groups
            .iter()
            .map(|lines| lines.join("\n"))
            .collect::<Vec<_>>()
            .join(between)
    }
}

/// Tells a person that something did not go well.
pub fn say_problem(problem: &impl std::fmt::Display) {
    anstream::eprintln!("{}", Look::of_problems().problem(&problem.to_string()));
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEEN: Look = Look { is_seen: true };
    const PLAIN: Look = Look { is_seen: false };

    #[test]
    fn is_the_plain_text_where_nobody_looks() {
        let groups = [vec!["a".to_owned(), "b".to_owned()], vec!["c".to_owned()]];
        assert_eq!(
            PLAIN.problem("Sign in with: loft login <address>"),
            "Sign in with: loft login <address>"
        );
        assert_eq!(PLAIN.dotted(Standing::Good, "It is there"), "It is there");
        assert_eq!(PLAIN.done("Paused"), "Paused");
        assert_eq!(PLAIN.grouped(&groups), "a\nb\nc");
        assert_eq!(SEEN.grouped(&groups), "a\nb\n\nc");
    }

    #[test]
    fn shows_the_command_that_comes_next_as_one() {
        let shown = SEEN.leading("Nobody is signed in. Sign in with: loft login <address>\n\nAnd more");
        let command = SEEN.command("loft login <address>");
        assert_eq!(
            shown,
            format!("Nobody is signed in. Sign in with: {command}\n\nAnd more")
        );
        assert!(command.starts_with('\u{1b}') && command.ends_with("\u{1b}[0m"));
        assert_eq!(SEEN.leading("There is no folder a: b"), "There is no folder a: b");
    }
}
