//! Asking the user a yes/no question in a Herdr popup pane.
//!
//! **The waiting side is the kit's now.** `dialog::ask` owns the machinery this module
//! used to carry: the answer channel, the started marker, the liveness check, the two
//! deadlines, and a busy popup falling back to a notification. That machinery was
//! promoted out of this very file, so what came back is this plugin's own code
//! generalised against two sibling plugins, and the seams are the new part.
//!
//! A plugin pane is a **separate process**, so its answer has to travel back to the
//! process applying the layout. The channel is a file: the kit makes a path, hands it to
//! the popup through `plugin.pane.open`'s `env` map, and waits for the popup to write
//! into it. The popup is this same binary under `--confirm`, so there is one language and
//! one place the question is worded.
//!
//! Three things about `plugin.pane.open`, all measured on 0.9.0, 2026-09-09:
//!
//! 1. **A success answers `{"type":"ok"}` and carries no pane id.** It can fail —
//!    `ui_busy` when a popup is already open — but it never hands back a handle, so
//!    the popup cannot be polled for by id and cannot be closed by id.
//! 2. **A plugin pane does not appear in `pane.list`.** So it cannot be found by id
//!    afterwards either.
//! 3. **The pane's command process does run**, and was observed running in a server
//!    with no UI client attached.
//!
//! Between them there is no way to learn from Herdr whether the popup is up. So the
//! popup reports itself: it writes its own process id to a second file the instant it
//! starts, before drawing anything. The kit's `ask` reads that marker, which is what
//! lets a popup the user closed be noticed at once rather than waited out.
//!
//! # The popup half stays here, and the reason is the key bindings
//!
//! 🚨 **The kit ships a popup half, `dialog::run`, and this plugin does not use it.** It
//! binds **Enter** to the primary button and resolves a click only on a button
//! rectangle. Both are right for the kit's four styled states, and both are wrong here:
//!
//! - This dialog's primary answer **destroys a pane running an agent**, whose work cannot
//!   be recovered. Today Enter is inert and `y` is the only way to reach that answer.
//!   Moving it to Enter puts an unrecoverable action on the key people press to dismiss
//!   things, and the commit that unbound `n` and `q` did so precisely because an answer
//!   that destructive must not be reachable by habit.
//! - **A click anywhere in this pane dismisses.** Measured on 0.9.0: Herdr forwards a
//!   click inside a plugin pane to that pane, SGR-encoded and rebased to pane-local
//!   coordinates, and does not forward one outside it. There is nothing to aim at in a
//!   two-line question, so the whole pane is the dismiss target — which is what "click to
//!   get out" has to mean in a dialog with no buttons drawn.
//!
//! So the kit carries everything that had to be measured against a live server, and this
//! file carries the two bindings that are a decision about this plugin's own risk. The
//! reading step is still the kit's: `dialog::Popup::from_env` parses what `ask` sent, so
//! the two halves cannot disagree about the vocabulary, and the words on the wire are
//! `dialog::PRIMARY_WORD` and `dialog::CANCEL_WORD` rather than a pair of this plugin's
//! own.
//!
//! **Two answers, and every failure is the second.**
//!
//! - `y` closes the pane running the agent and rebuilds the tab clean.
//! - `esc`, `Ctrl-C`, or a **click anywhere in the pane**, changes nothing at all.
//!
//! There was a third answer, `n`, which kept the agent and built the layout around it.
//! It is gone because the engine cannot express it: `layout.apply` replaces a tab
//! wholesale and `pane_id` on a leaf is output-only, so a running agent cannot be
//! carried into a new tree. Mike dropped the requirement rather than the rewrite, on the
//! grounds that new panes are being made anyway.
//!
//! **`n` and `q` are not bound to anything now.** They were briefly kept as cancel
//! aliases, on the theory that somebody used to pressing `n` would otherwise destroy the
//! pane it used to protect. Mike says `n` was never a habit of his, so the aliases
//! defended against nothing. Pressing one does nothing at all and the dialog stays open,
//! which is **not** the same as cancelling and is deliberately not the same: the
//! destructive answer is one keystroke away, so an unbound key must not resolve the
//! question in either direction.
//!
//! A dismissed popup, a popup that could not be opened, a question that timed out, and
//! an answer nobody recognises all mean **`esc`**. That reasoning is unchanged by losing
//! `n`: a popup the user closed or ignored is the same class of event as a misfire, and
//! acting on silence is the thing being prevented.

use crossterm::event::{KeyCode, KeyModifiers, MouseEventKind};
use herdr_plugin_kit::api::client::Client;
use herdr_plugin_kit::dialog::{self, Buttons, Dialog, Explained, State, Unanswered};
use herdr_plugin_kit::env::Environment;

use crate::api::PLUGIN_ID;

/// The pane entrypoint this plugin declares for its confirmation.
///
/// Re-exported from the kit rather than restated, because `dialog::ask` puts this exact
/// string in the request. A constant of this plugin's own could disagree with it, and a
/// `plugin.pane.open` naming an entrypoint the manifest does not declare opens nothing
/// and answers "change nothing" — which would silently stop every rebuild from ever
/// closing an agent pane.
pub const PANE_ENTRYPOINT: &str = dialog::ENTRYPOINT;

/// The primary button's label, and the words the popup draws beside `y`.
///
/// The kit draws each button's key affordance and leaves the label to the caller. This
/// popup draws both itself, but the label still travels through the kit's environment
/// variable, so the question and its answers are worded in one place.
pub const CLOSE_IT_LABEL: &str = "close it and rebuild the tab";

/// The cancel affordance's label.
pub const DO_NOTHING_LABEL: &str = "change nothing";

/// The two things the user can mean.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Answer {
    /// `y`: close the pane running the agent and rebuild the tab clean.
    CloseIt,
    /// `esc`, or any failure to ask or be answered: change nothing at all.
    DoNothing,
}

/// Ask `question` in a popup and wait for the answer.
///
/// Returns `(answer, note)`: the note is what the caller reports, so the reason a
/// question went unanswered is never swallowed.
///
/// `title` heads the question and `question` is the body, which is how the kit carries a
/// dialog. The state is `Danger` because the primary answer destroys work that cannot be
/// recovered, and that is the one state whose glyph says so without colour.
pub fn ask(client: &Client, title: &str, question: &str) -> (Answer, Option<String>) {
    let answered = dialog::ask(
        &mut client.clone(),
        PLUGIN_ID,
        &Dialog::new(State::Danger, title, question),
        &Buttons::new(CLOSE_IT_LABEL, DO_NOTHING_LABEL),
    );
    read(answered)
}

/// What the kit's answer means here.
///
/// 🔑 **Only an explicit primary answer acts.** `Answer::chose_primary` is the kit's one
/// call for that, and it is used rather than a match so that a variant the kit adds later
/// cannot fall through to closing a pane. Everything else changes nothing, and says why:
/// a silent no-op after a keypress reads as a broken keybinding.
pub fn read(answered: dialog::Answer) -> (Answer, Option<String>) {
    if answered.chose_primary() {
        return (Answer::CloseIt, None);
    }
    (Answer::DoNothing, Some(why(&answered)))
}

/// The sentence the caller reports, one per way of not being answered.
///
/// ⚠️ **No deadline is quoted.** The startup window and the wait are the kit's constants
/// and are private to it, so a number written here would be a second copy free to rot
/// into a lie about how long this process actually waited.
fn why(answered: &dialog::Answer) -> String {
    let left_alone = "so the tab was left alone";
    match answered {
        dialog::Answer::Primary => unreachable!("read() answers before it reaches here"),
        dialog::Answer::Cancel => {
            format!("the confirmation was cancelled, {}", left_alone)
        }
        dialog::Answer::Unanswered(Unanswered::Unrecognised(word)) => format!(
            "the confirmation answered \"{}\", which is neither choice, {}",
            word, left_alone
        ),
        dialog::Answer::Unanswered(Unanswered::Dismissed) => {
            format!("the confirmation was dismissed, {}", left_alone)
        }
        dialog::Answer::Unanswered(Unanswered::NeverShown) => {
            format!("the confirmation never started, {}", left_alone)
        }
        dialog::Answer::Unanswered(Unanswered::TimedOut) => {
            format!("the question went unanswered, {}", left_alone)
        }
        dialog::Answer::Unanswered(Unanswered::Failed(e)) => format!(
            "could not open the confirmation popup, {}: {}",
            left_alone, e
        ),
        // A popup was already open somewhere, possibly in another workspace: the limit
        // is global. A notification cannot collect an answer, so the question was never
        // asked, and the toast only explains why nothing appeared.
        dialog::Answer::Unanswered(Unanswered::Busy(explained)) => format!(
            "another dialog is already open, so the question could not be asked and {}. {}",
            left_alone,
            explanation(explained)
        ),
    }
}

/// Whether the explanation of a busy popup reached the user.
///
/// 🚨 **Read rather than assumed.** Four of the five delivery reasons mean the user saw
/// nothing, so reporting "we told them" on a `rate_limited` toast would remove the last
/// signal that this run left somebody confused about why no dialog appeared.
fn explanation(explained: &Explained) -> String {
    match explained {
        Explained::Reason(reason) => {
            format!("Herdr answered \"{:?}\" to the toast explaining it", reason)
        }
        Explained::Unreachable(e) => {
            format!("the toast explaining it could not be sent either: {}", e)
        }
    }
}

/// The `--confirm` side: draw the question in the popup and record the answer.
///
/// One keypress, no Enter. There is no ratatui here on purpose: a yes/no needs no
/// widgets, no layout engine and no render loop, and Herdr already draws the pane frame
/// and puts the manifest's `title` on it. A few `println!`s and one key is the whole
/// interface.
///
/// What to draw comes from `dialog::Popup::from_env`, so the reading step is the kit's
/// and the two halves of one binary cannot disagree about the variable names.
pub fn run_popup(env: &Environment) -> Result<(), String> {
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

    let buttons = popup
        .buttons
        .unwrap_or_else(|| Buttons::new(CLOSE_IT_LABEL, DO_NOTHING_LABEL));

    if !popup.dialog.title.is_empty() {
        println!("{}", popup.dialog.title);
        println!();
    }
    println!("{}", popup.dialog.body);
    println!();
    println!("  y    {}", buttons.primary);
    println!("  esc  {}", buttons.cancel);
    println!();
    println!("  A click anywhere in this pane also changes nothing.");
    println!();
    use std::io::Write;
    let _ = std::io::stdout().flush();

    let answer = read_choice();

    std::fs::write(&answer_path, answer).map_err(|e| {
        format!(
            "cannot write the answer to {}: {}",
            answer_path.display(),
            e
        )
    })?;

    println!();
    println!(
        "{}",
        match answer {
            dialog::PRIMARY_WORD => "Closing it and rebuilding.",
            _ => "Changing nothing.",
        }
    );
    Ok(())
}

/// One keypress, or one line where there is no terminal to read a keypress from.
///
/// Raw mode needs a tty. The popup always has one, being a real pane; a test harness
/// piping stdin does not, and neither would a stray invocation from a script. Rather
/// than fail there, it falls back to a line — which keeps both choices answerable either
/// way and means the fallback is exercised by the suite rather than being untested code
/// that only runs when something has gone wrong.
fn read_choice() -> &'static str {
    match read_key() {
        Some(answer) => answer,
        None => read_line(),
    }
}

/// What one key means, or `None` for "not an answer, keep waiting".
///
/// Pure, and separated from the reading loop so that every binding is checked by the
/// suite rather than only by hand.
///
/// 🚨 **`y` and not Enter, deliberately, and this is the divergence from the kit's own
/// popup half.** The primary answer destroys a pane running an agent, and Enter is the
/// key people press to dismiss things they have not read. The kit binds Enter because its
/// four states are general; this dialog has one risk and it is unrecoverable.
///
/// **An unlisted key is ignored and the dialog stays open.** That is not the same as
/// cancelling, and the difference matters: the destructive answer is one keystroke away,
/// so a key nobody bound must not resolve the question in either direction.
fn key_answer(code: KeyCode, modifiers: KeyModifiers) -> Option<&'static str> {
    match code {
        KeyCode::Char('y') | KeyCode::Char('Y') => Some(dialog::PRIMARY_WORD),
        KeyCode::Esc => Some(dialog::CANCEL_WORD),
        // Ctrl-C in raw mode is a key event, not a signal, and somebody pressing it
        // means to get out.
        KeyCode::Char('c') if modifiers.contains(KeyModifiers::CONTROL) => {
            Some(dialog::CANCEL_WORD)
        }
        _ => None,
    }
}

/// What one mouse event means, or `None` for "not an answer, keep waiting".
///
/// **A button press dismisses, and nothing else does.** Motion is not an answer: mouse
/// capture reports movement as well as clicks, so acting on it would close the dialog
/// the instant the pointer crossed the pane. Scrolling is not an answer either, because
/// it is not a click.
///
/// **No mouse event can ever confirm.** A stray click destroying an agent's work is the
/// failure this whole dialog exists to prevent, so the destructive answer stays on an
/// explicit `y`.
///
/// Any button qualifies. There is nothing to aim at in this dialog, so there is no
/// reading of a right-click that differs from a left one: both mean "get out".
fn mouse_answer(kind: MouseEventKind) -> Option<&'static str> {
    match kind {
        MouseEventKind::Down(_) => Some(dialog::CANCEL_WORD),
        _ => None,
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

fn read_key() -> Option<&'static str> {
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
                if let Some(answer) = key_answer(code, modifiers) {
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
            Err(_) => return Some(dialog::CANCEL_WORD),
        }
    }
}

/// One line, where there is no terminal to read a keypress or a click from.
///
/// ⚠️ **Only `y` or `yes` reaches the primary answer**, matching the raw-mode binding. The
/// kit's own line fallback reads an empty line as the primary, because its raw-mode
/// binding is Enter; that inversion is exactly why this half is not the kit's. A bare
/// Enter here changes nothing.
fn read_line() -> &'static str {
    let mut typed = String::new();
    match std::io::stdin().read_line(&mut typed) {
        // End of input is not an answer.
        Ok(0) | Err(_) => dialog::CANCEL_WORD,
        Ok(_) => match typed.trim().to_ascii_lowercase().as_str() {
            "y" | "yes" => dialog::PRIMARY_WORD,
            _ => dialog::CANCEL_WORD,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NONE: KeyModifiers = KeyModifiers::NONE;

    fn answered(word: &str) -> dialog::Answer {
        match word {
            dialog::PRIMARY_WORD => dialog::Answer::Primary,
            dialog::CANCEL_WORD => dialog::Answer::Cancel,
            other => dialog::Answer::Unanswered(Unanswered::Unrecognised(other.to_string())),
        }
    }

    #[test]
    fn the_two_words_map_to_the_two_answers() {
        assert_eq!(read(answered(dialog::PRIMARY_WORD)).0, Answer::CloseIt);
        assert_eq!(read(answered(dialog::CANCEL_WORD)).0, Answer::DoNothing);
    }

    #[test]
    fn the_word_the_third_answer_used_is_no_longer_acted_on() {
        // `keep` used to mean "keep the agent and build around it". A popup left over
        // from an older build, or anything else still sending it, must change nothing
        // rather than fall through to destroying the pane.
        assert_eq!(read(answered("keep")).0, Answer::DoNothing);
    }

    #[test]
    fn only_the_exact_word_closes_a_pane() {
        // The safety property in one place. Every one of these would otherwise be
        // able to close a pane running an agent, whose work cannot be recovered.
        for outcome in [
            answered(dialog::CANCEL_WORD),
            answered("keep"),
            answered(""),
            answered("maybe"),
            answered("PRIMARY"),
            answered("y"),
            answered("yes"),
            answered("close"),
            dialog::Answer::Unanswered(Unanswered::Dismissed),
            dialog::Answer::Unanswered(Unanswered::NeverShown),
            dialog::Answer::Unanswered(Unanswered::TimedOut),
            dialog::Answer::Unanswered(Unanswered::Failed("refused".to_string())),
            dialog::Answer::Unanswered(Unanswered::Busy(Explained::Unreachable(
                "no socket".to_string(),
            ))),
        ] {
            assert_ne!(read(outcome).0, Answer::CloseIt);
        }
    }

    #[test]
    fn every_failure_to_be_answered_changes_nothing() {
        // A dismissed or unanswered popup is the same class of event as a misfire, and
        // the only other answer destroys a pane running an agent.
        for outcome in [
            dialog::Answer::Unanswered(Unanswered::Dismissed),
            dialog::Answer::Unanswered(Unanswered::NeverShown),
            dialog::Answer::Unanswered(Unanswered::TimedOut),
            answered("maybe"),
            answered(""),
        ] {
            assert_eq!(read(outcome).0, Answer::DoNothing);
        }
    }

    #[test]
    fn an_acted_on_answer_is_silent_and_every_other_ending_explains_itself() {
        // A silent no-op after a keypress reads as a broken keybinding.
        assert_eq!(read(answered(dialog::PRIMARY_WORD)).1, None);
        assert!(read(answered(dialog::CANCEL_WORD))
            .1
            .unwrap()
            .contains("cancelled"));
        assert!(read(answered("maybe"))
            .1
            .unwrap()
            .contains("neither choice"));
        for (outcome, needle) in [
            (Unanswered::Dismissed, "dismissed"),
            (Unanswered::NeverShown, "never started"),
            (Unanswered::TimedOut, "unanswered"),
            (
                Unanswered::Failed("refused".to_string()),
                "could not open the confirmation popup",
            ),
            (
                Unanswered::Busy(Explained::Unreachable("no socket".to_string())),
                "already open",
            ),
        ] {
            let note = read(dialog::Answer::Unanswered(outcome)).1.unwrap();
            assert!(note.contains(needle), "{:?} does not say {}", note, needle);
        }
    }

    #[test]
    fn a_busy_popup_reports_whether_its_explanation_landed() {
        // Four of the five delivery reasons mean the user saw nothing, so a fallback
        // reported as delivered removes the last signal that somebody is confused.
        use herdr_plugin_kit::api::generated::NotificationShowReason;

        let shown = read(dialog::Answer::Unanswered(Unanswered::Busy(
            Explained::Reason(NotificationShowReason::Shown),
        )))
        .1
        .unwrap();
        assert!(shown.contains("Shown"), "{}", shown);

        let dropped = read(dialog::Answer::Unanswered(Unanswered::Busy(
            Explained::Reason(NotificationShowReason::RateLimited),
        )))
        .1
        .unwrap();
        assert!(dropped.contains("RateLimited"), "{}", dropped);
        assert_ne!(shown, dropped, "both reasons read as the same outcome");
    }

    #[test]
    fn only_y_confirms_and_only_escape_or_ctrl_c_cancels() {
        assert_eq!(
            key_answer(KeyCode::Char('y'), NONE),
            Some(dialog::PRIMARY_WORD)
        );
        assert_eq!(
            key_answer(KeyCode::Char('Y'), NONE),
            Some(dialog::PRIMARY_WORD)
        );
        assert_eq!(key_answer(KeyCode::Esc, NONE), Some(dialog::CANCEL_WORD));
        assert_eq!(
            key_answer(KeyCode::Char('c'), KeyModifiers::CONTROL),
            Some(dialog::CANCEL_WORD)
        );
    }

    #[test]
    fn enter_is_not_bound_here_even_though_the_kit_binds_it() {
        // 🚨 The one binding this plugin refuses to take from the kit. `dialog::run`
        // reads Enter as the primary button, and the primary answer here destroys a pane
        // running an agent. Enter is the key people press to dismiss something they have
        // not read, so it stays unbound and the dialog stays open.
        assert_eq!(key_answer(KeyCode::Enter, NONE), None);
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
            assert_eq!(key_answer(code, NONE), None, "{:?} still answers", code);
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
            assert_eq!(key_answer(code, NONE), None, "{:?} answered", code);
        }
        // A bare `c` is not Ctrl-C, and reading it as one would put the modifier check
        // there for nothing.
        assert_eq!(key_answer(KeyCode::Char('c'), NONE), None);
    }

    #[test]
    fn a_click_dismisses_and_no_mouse_event_can_ever_confirm() {
        use crossterm::event::MouseButton;

        for button in [MouseButton::Left, MouseButton::Right, MouseButton::Middle] {
            assert_eq!(
                mouse_answer(MouseEventKind::Down(button)),
                Some(dialog::CANCEL_WORD),
                "{:?} did not dismiss",
                button
            );
        }
        // The safety property, stated as its own assertion rather than left implied by
        // the arm above: a stray click destroying an agent's work is the failure this
        // dialog exists to prevent.
        for kind in [
            MouseEventKind::Down(MouseButton::Left),
            MouseEventKind::Up(MouseButton::Left),
            MouseEventKind::Drag(MouseButton::Left),
            MouseEventKind::Moved,
            MouseEventKind::ScrollUp,
            MouseEventKind::ScrollDown,
        ] {
            assert_ne!(
                mouse_answer(kind),
                Some(dialog::PRIMARY_WORD),
                "{:?} confirmed",
                kind
            );
        }
    }

    #[test]
    fn a_click_anywhere_dismisses_rather_than_only_on_a_button() {
        // 🚨 The second binding this plugin refuses to take from the kit. `dialog::run`
        // hit-tests a click against the two button rectangles and resolves nothing on
        // the body, which is right for a drawn frame with buttons in it. This popup
        // draws no buttons, so a click with nothing to aim at has to mean "get out" or
        // mean nothing at all, and Herdr forwards only clicks inside this pane.
        assert_eq!(
            mouse_answer(MouseEventKind::Down(crossterm::event::MouseButton::Left)),
            Some(dialog::CANCEL_WORD)
        );
    }

    #[test]
    fn the_two_words_are_distinct() {
        // They travel through a file between two processes, so a collision would make
        // one choice unreachable.
        assert_ne!(dialog::PRIMARY_WORD, dialog::CANCEL_WORD);
    }
}
