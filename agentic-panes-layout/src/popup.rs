//! The popup half of every question this plugin asks: the `dialog` pane, run as
//! `--confirm`.
//!
//! Two questions share it, because the kit fixes one entrypoint (`dialog::ENTRYPOINT`) and
//! the manifest declares one pane for it: the rebuild confirmation in `confirm`, and the
//! update offer in `update`. So this half draws **whatever buttons it was sent** and binds
//! exactly the key each one resolved to, and nothing here knows which question it is
//! drawing.
//!
//! The reading step is the kit's: `dialog::Popup::from_env` parses what `dialog::ask`
//! sent, so the two halves cannot disagree about the vocabulary. The words written back
//! are the kit's too: a button's index, or `dialog::DISMISSED_WORD` when nobody chose one.
//!
//! # Why this is not the kit's `dialog::run`
//!
//! 🚨 **The kit's half fires a button when it is clicked, and ignores a click on the
//! body.** The confirmation's first button destroys a pane running an agent, whose work
//! cannot be recovered, and a click is the most habitual input there is. So here **no
//! mouse event can ever choose a button**: a click anywhere in the pane dismisses, which
//! answers no button and changes nothing. Measured on 0.9.0: Herdr forwards a click
//! inside a plugin pane to that pane, SGR-encoded and rebased to pane-local coordinates,
//! and does not forward one outside it.
//!
//! The keys are the kit's rule, read through `Button::keys`: a caller that names `y` on
//! its first button leaves Enter answering nothing, and a key nobody resolved to is
//! ignored while the dialog stays open. **Ctrl-C always dismisses**, and nothing can
//! rebind it.

use crossterm::event::{KeyCode, KeyModifiers, MouseEventKind};
use herdr_plugin_kit::dialog::{self, Button, Key};
use herdr_plugin_kit::env::Environment;

/// Draw the question in the popup and record the answer.
///
/// One keypress, no Enter unless a button asked for it. There is no ratatui here on
/// purpose: a question needs no widgets, no layout engine and no render loop, and Herdr
/// already draws the pane frame and puts the manifest's `title` on it.
pub fn run(env: &Environment) -> Result<(), String> {
    let popup = dialog::Popup::from_env(env);

    // Report that a pane really appeared, before drawing anything. The waiting side
    // cannot learn this from `plugin.pane.open`, which answers `ok` either way, and
    // the process id is what lets a popup the user closes be noticed at once.
    if let Some(started) = &popup.started_file {
        let _ = std::fs::write(started, std::process::id().to_string());
    }

    // Fail closed rather than draw a prompt whose answer goes nowhere: the waiting side
    // would then time out and the user would think they had been heard.
    let answer_path = popup.answer_file.ok_or_else(|| {
        format!(
            "{} is not set; nothing to answer into",
            dialog::ANSWER_FILE_VAR
        )
    })?;

    // A request carrying no buttons at all is not one this plugin sends. Drawing the
    // confirmation's own pair keeps it answerable, and both of its answers are safe to
    // write back: "0" can only act where the asking side really offered a first button.
    let buttons = match popup.buttons.is_empty() {
        true => crate::confirm::buttons(),
        false => popup.buttons,
    };
    let keys = Button::keys(&buttons);

    if !popup.dialog.title.is_empty() {
        println!("{}", popup.dialog.title);
        println!();
    }
    println!("{}", popup.dialog.body);
    println!();
    // What is drawn beside each label is exactly what `key_answer` binds, from one list,
    // so the screen cannot offer a key that answers something else.
    for (key, button) in keys.iter().zip(&buttons) {
        println!("  {:<4} {}", key.drawn(), button.label);
    }
    println!();
    println!("  A click anywhere in this pane dismisses it and changes nothing.");
    println!();
    use std::io::Write;
    let _ = std::io::stdout().flush();

    let answer = match read_key(&keys) {
        Some(answer) => answer,
        None => line_answer(&keys, read_line().as_deref()),
    };

    std::fs::write(&answer_path, &answer).map_err(|e| {
        format!(
            "cannot write the answer to {}: {}",
            answer_path.display(),
            e
        )
    })?;

    println!();
    println!("{}", farewell(&buttons, &answer));
    Ok(())
}

/// What the popup writes for the button at `index`.
///
/// 🔑 **The kit rebuilds `index.to_string()` to match an answer** rather than parsing
/// one, so `00` or `+0` would be unrecognised and a choice would silently change nothing.
pub fn word(index: usize) -> String {
    index.to_string()
}

/// The last line drawn, saying which way it went.
fn farewell(buttons: &[Button], answer: &str) -> String {
    match buttons.iter().enumerate().find(|(i, _)| word(*i) == answer) {
        Some((_, button)) => {
            let mut chars = button.label.chars();
            match chars.next() {
                Some(first) => format!("{}{}.", first.to_uppercase(), chars.as_str()),
                None => "Chosen.".to_string(),
            }
        }
        None => "Dismissed. Nothing was chosen.".to_string(),
    }
}

/// Whether this key code is this key. Modifiers are not consulted, as before.
fn is(key: Key, code: KeyCode) -> bool {
    match (key, code) {
        (Key::Enter, KeyCode::Enter) => true,
        (Key::Escape, KeyCode::Esc) => true,
        (Key::Char(key), KeyCode::Char(typed)) => typed.eq_ignore_ascii_case(&key),
        _ => false,
    }
}

/// What one key means, or `None` for "not an answer, keep waiting".
///
/// Pure, and separated from the reading loop so that every binding is checked by the
/// suite rather than only by hand.
///
/// **Ctrl-C answers no button**, and it is checked first so that no button can shadow
/// it. It writes `dialog::DISMISSED_WORD`, which is the kit's rule since 0.5.0.
///
/// **An unlisted key is ignored and the dialog stays open.** That is not the same as
/// cancelling, and the difference matters: a destructive answer can be one keystroke
/// away, so a key nobody bound must not resolve the question in either direction.
pub fn key_answer(keys: &[Key], code: KeyCode, modifiers: KeyModifiers) -> Option<String> {
    // Ctrl-C in raw mode is a key event, not a signal, and somebody pressing it means to
    // get out.
    if code == KeyCode::Char('c') && modifiers.contains(KeyModifiers::CONTROL) {
        return Some(dialog::DISMISSED_WORD.to_string());
    }
    keys.iter().position(|key| is(*key, code)).map(word)
}

/// What one mouse event means, or `None` for "not an answer, keep waiting".
///
/// **A button press dismisses, and nothing else does.** It answers no button, because
/// no mouse event may ever choose one. Motion is not an answer: mouse capture reports
/// movement as well as clicks, so acting on it would close the dialog the instant the
/// pointer crossed the pane. Scrolling is not a click either.
///
/// Any mouse button qualifies. There is no reading of a right-click that differs from a
/// left one here: both mean "get out".
pub fn mouse_answer(kind: MouseEventKind) -> Option<String> {
    match kind {
        MouseEventKind::Down(_) => Some(dialog::DISMISSED_WORD.to_string()),
        _ => None,
    }
}

/// What one typed line means, where there is no terminal to read a keypress from.
///
/// `None` is end of input or a read error, which chose nothing and so dismisses.
///
/// A line naming a button's key chooses that button, and `yes` counts as `y`. ⚠️ **Any
/// other line, a bare Enter included, is the button Escape answers**: with no Escape key
/// to press here, typing something else is how somebody says no. A dialog with no such
/// button dismisses instead. **An empty line never chooses the button Enter answers**,
/// because acting on an empty line is acting on nothing.
pub fn line_answer(keys: &[Key], typed: Option<&str>) -> String {
    let Some(typed) = typed else {
        return dialog::DISMISSED_WORD.to_string();
    };
    let typed = typed.trim().to_ascii_lowercase();
    let named = keys.iter().position(|key| match key {
        Key::Char(c) => {
            typed == c.to_ascii_lowercase().to_string() || (*c == 'y' && typed == "yes")
        }
        Key::Escape => typed == dialog::ESCAPE_KEY,
        Key::Enter => false,
    });
    match named.or_else(|| keys.iter().position(|key| *key == Key::Escape)) {
        Some(index) => word(index),
        None => dialog::DISMISSED_WORD.to_string(),
    }
}

/// Raw mode and mouse capture, restored on every way out.
///
/// A `Drop` guard rather than a call after the loop, because the terminal state is the
/// pane's and outlives this function on every path a plain call would miss: an early
/// return, an error, a panic. A pane left in raw mode with mouse reporting on is a pane
/// that prints escape sequences at whoever uses it next.
struct TerminalState;

impl TerminalState {
    fn enter() -> Option<TerminalState> {
        crossterm::terminal::enable_raw_mode().ok()?;
        // Measured on 0.9.0: Herdr forwards a click inside a plugin pane to that pane as
        // an SGR sequence, rebased to pane-local coordinates, and does not forward a
        // click outside it. This is the request that makes it do so.
        let _ = crossterm::execute!(std::io::stdout(), crossterm::event::EnableMouseCapture);
        Some(TerminalState)
    }
}

impl Drop for TerminalState {
    fn drop(&mut self) {
        let _ = crossterm::execute!(std::io::stdout(), crossterm::event::DisableMouseCapture);
        let _ = crossterm::terminal::disable_raw_mode();
    }
}

/// One keypress or click, or `None` where there is no terminal.
///
/// Raw mode needs a tty. The popup always has one, being a real pane. A test harness
/// piping stdin does not, and it falls back to a line, which keeps the fallback exercised
/// by the suite rather than being untested code.
fn read_key(keys: &[Key]) -> Option<String> {
    use crossterm::event::{read, Event, KeyEvent, KeyEventKind};

    let _terminal = TerminalState::enter()?;
    loop {
        match read() {
            Ok(Event::Key(KeyEvent {
                code,
                modifiers,
                kind,
                ..
            })) => {
                // A key press and its release both arrive on some terminals; acting on
                // both would read one keystroke as two.
                if kind != KeyEventKind::Press {
                    continue;
                }
                if let Some(answer) = key_answer(keys, code, modifiers) {
                    return Some(answer);
                }
            }
            Ok(Event::Mouse(event)) => {
                if let Some(answer) = mouse_answer(event.kind) {
                    return Some(answer);
                }
            }
            // Anything else, such as a resize, is not an answer.
            Ok(_) => continue,
            // A terminal that stopped answering chose nothing.
            Err(_) => return Some(dialog::DISMISSED_WORD.to_string()),
        }
    }
}

/// One line from stdin, or `None` at end of input or on a read error.
fn read_line() -> Option<String> {
    let mut typed = String::new();
    match std::io::stdin().read_line(&mut typed) {
        Ok(0) | Err(_) => None,
        Ok(_) => Some(typed),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::confirm::{self, CLOSE_IT_WORD, DO_NOTHING_WORD};

    const NONE: KeyModifiers = KeyModifiers::NONE;

    fn confirm_keys() -> Vec<Key> {
        Button::keys(&confirm::buttons())
    }

    fn answer(code: KeyCode) -> Option<String> {
        key_answer(&confirm_keys(), code, NONE)
    }

    #[test]
    fn only_y_confirms_escape_cancels_and_ctrl_c_dismisses() {
        assert_eq!(answer(KeyCode::Char('y')).as_deref(), Some(CLOSE_IT_WORD));
        assert_eq!(answer(KeyCode::Char('Y')).as_deref(), Some(CLOSE_IT_WORD));
        assert_eq!(answer(KeyCode::Esc).as_deref(), Some(DO_NOTHING_WORD));
        assert_eq!(
            key_answer(&confirm_keys(), KeyCode::Char('c'), KeyModifiers::CONTROL).as_deref(),
            Some(dialog::DISMISSED_WORD)
        );
    }

    #[test]
    fn ctrl_c_dismisses_even_when_a_button_is_on_c() {
        // The one way out nothing can rebind, which is the kit's rule too.
        let keys = [Key::Char('c'), Key::Escape];
        assert_eq!(
            key_answer(&keys, KeyCode::Char('c'), KeyModifiers::CONTROL).as_deref(),
            Some(dialog::DISMISSED_WORD)
        );
        assert_eq!(
            key_answer(&keys, KeyCode::Char('c'), NONE).as_deref(),
            Some("0")
        );
    }

    #[test]
    fn enter_answers_nothing_unless_a_button_resolved_to_it() {
        // 🚨 The confirmation's first answer destroys a pane running an agent, and Enter
        // is the key people press to dismiss something they have not read.
        assert_eq!(answer(KeyCode::Enter), None);
        assert_eq!(
            key_answer(&[Key::Enter, Key::Escape], KeyCode::Enter, NONE).as_deref(),
            Some("0")
        );
    }

    #[test]
    fn the_letter_aliases_for_cancelling_are_gone_and_do_not_cancel() {
        // `n` and `q` were bound to defend against a habit Mike says he never had. An
        // unbound key must be ignored rather than reassigned, and ignored is not
        // cancelled: the dialog stays open and waits for a real answer.
        for code in [
            KeyCode::Char('n'),
            KeyCode::Char('N'),
            KeyCode::Char('q'),
            KeyCode::Char('Q'),
        ] {
            assert_eq!(answer(code), None, "{:?} still answers", code);
        }
    }

    #[test]
    fn an_unbound_key_is_ignored_rather_than_answering_either_way() {
        for code in [
            KeyCode::Enter,
            KeyCode::Char(' '),
            KeyCode::Char('x'),
            KeyCode::Backspace,
            KeyCode::Tab,
            KeyCode::Up,
            KeyCode::F(1),
        ] {
            assert_eq!(answer(code), None, "{:?} answered", code);
        }
        // A bare `c` is not Ctrl-C, and reading it as one would put the modifier check
        // there for nothing.
        assert_eq!(answer(KeyCode::Char('c')), None);
    }

    #[test]
    fn a_key_answers_the_index_of_the_button_it_resolved_to() {
        // The offer's list, and any other: the index follows the list, not the letter.
        let keys = [Key::Char('u'), Key::Escape];
        assert_eq!(
            key_answer(&keys, KeyCode::Char('u'), NONE).as_deref(),
            Some("0")
        );
        assert_eq!(key_answer(&keys, KeyCode::Esc, NONE).as_deref(), Some("1"));
        assert_eq!(key_answer(&keys, KeyCode::Char('y'), NONE), None);
    }

    #[test]
    fn a_click_dismisses_and_no_mouse_event_can_ever_choose_a_button() {
        use crossterm::event::MouseButton;

        for button in [MouseButton::Left, MouseButton::Right, MouseButton::Middle] {
            assert_eq!(
                mouse_answer(MouseEventKind::Down(button)).as_deref(),
                Some(dialog::DISMISSED_WORD),
                "{:?} did not dismiss",
                button
            );
        }
        // The safety property, stated as its own assertion rather than left implied by
        // the arm above: a stray click destroying an agent's work is the failure the
        // confirmation exists to prevent.
        for kind in [
            MouseEventKind::Down(MouseButton::Left),
            MouseEventKind::Up(MouseButton::Left),
            MouseEventKind::Drag(MouseButton::Left),
            MouseEventKind::Moved,
            MouseEventKind::ScrollUp,
            MouseEventKind::ScrollDown,
        ] {
            let got = mouse_answer(kind);
            assert!(
                got.is_none() || got.as_deref() == Some(dialog::DISMISSED_WORD),
                "{:?} answered {:?}",
                kind,
                got
            );
        }
    }

    #[test]
    fn a_line_names_a_button_or_says_no() {
        let keys = confirm_keys();
        for typed in ["y\n", "Y\n", "yes\n", "YES\n"] {
            assert_eq!(
                line_answer(&keys, Some(typed)),
                CLOSE_IT_WORD,
                "{:?}",
                typed
            );
        }
        for typed in ["\n", "n\n", "maybe\n", "yes please\n", "esc\n", " \n"] {
            assert_eq!(
                line_answer(&keys, Some(typed)),
                DO_NOTHING_WORD,
                "{:?}",
                typed
            );
        }
        assert_eq!(line_answer(&keys, None), dialog::DISMISSED_WORD);
    }

    #[test]
    fn an_empty_line_never_chooses_the_button_enter_answers() {
        let keys = [Key::Enter, Key::Char('x')];
        assert_eq!(line_answer(&keys, Some("\n")), dialog::DISMISSED_WORD);
    }

    #[test]
    fn the_farewell_names_the_choice_or_the_dismissal() {
        let buttons = confirm::buttons();
        assert_eq!(
            farewell(&buttons, CLOSE_IT_WORD),
            "Close it and rebuild the tab."
        );
        assert_eq!(farewell(&buttons, DO_NOTHING_WORD), "Change nothing.");
        assert!(farewell(&buttons, dialog::DISMISSED_WORD).contains("Dismissed"));
    }
}
