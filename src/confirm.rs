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
//! # The popup half is `popup`, and it is not the kit's
//!
//! 🚨 **The kit ships a popup half, `dialog::run`, and this plugin does not use it.**
//! Since kit 0.5.0 a caller names the key on each button, so the kit's half would no
//! longer put the destructive answer on Enter: `ask` below names `y` and `esc`, and Enter
//! then answers nothing there either. What still differs is the mouse. The kit's half
//! **fires a button when it is clicked**. This dialog's first answer **destroys a pane
//! running an agent**, whose work cannot be recovered, and a click is the most habitual
//! input there is. So `popup` draws the buttons itself, and **a click anywhere in the pane
//! dismisses and can never confirm**. The words on the wire are the kit's: a button's
//! index, or `dialog::DISMISSED_WORD` when nobody chose one.
//!
//! **Two answers, and every failure is the second.**
//!
//! - `y` closes the pane running the agent and rebuilds the tab clean.
//! - `esc`, `Ctrl-C`, or a **click anywhere in the pane**, changes nothing at all.
//!
//! ⚠️ **`esc` answers the "change nothing" button, and `Ctrl-C` or a click answers no
//! button at all.** That split is the kit's rule since 0.5.0 (SCOPE.md §7.5.8): Ctrl-C
//! aborts rather than choosing, because with a list of buttons every candidate is a real
//! action the user did not pick. Here both endings change nothing, so the outcome is the
//! one it was; only the sentence the caller reports differs ("cancelled" against
//! "dismissed").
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
//! acting on silence is the thing being prevented. 🚨 **An answer in kit 0.4.4's format
//! (`primary`, `cancel`) is one nobody recognises now**, so a popup left over from the
//! previous build changes nothing rather than closing a pane.

use herdr_plugin_kit::api::client::Client;
use herdr_plugin_kit::dialog::{self, Button, Dialog, Explained, Key, State, Unanswered};

use crate::api::PLUGIN_ID;

/// The pane entrypoint this plugin declares for its confirmation.
///
/// Re-exported from the kit rather than restated, because `dialog::ask` puts this exact
/// string in the request. A constant of this plugin's own could disagree with it, and a
/// `plugin.pane.open` naming an entrypoint the manifest does not declare opens nothing
/// and answers "change nothing" — which would silently stop every rebuild from ever
/// closing an agent pane.
pub const PANE_ENTRYPOINT: &str = dialog::ENTRYPOINT;

/// The first button's label, and the words the popup draws beside `y`.
///
/// The kit draws each button's key affordance and leaves the label to the caller. This
/// popup draws both itself, but the label still travels through the kit's environment
/// variable, so the question and its answers are worded in one place.
pub const CLOSE_IT_LABEL: &str = "close it and rebuild the tab";

/// The second button's label, the one `esc` answers.
pub const DO_NOTHING_LABEL: &str = "change nothing";

/// Where "close it" sits in the button list. The kit identifies a choice by index.
pub const CLOSE_IT: usize = 0;

/// Where "change nothing" sits in the button list.
pub const DO_NOTHING: usize = 1;

/// What the popup writes for "close it": the button's index, as the kit reads it back.
///
/// 🔑 **The kit rebuilds this spelling to match an answer** rather than parsing one, so
/// `00` or `+0` would be unrecognised. A test pins both words to `index.to_string()`,
/// and the rebuild suite drives them through the kit's real waiting half.
pub const CLOSE_IT_WORD: &str = "0";

/// What the popup writes for "change nothing".
pub const DO_NOTHING_WORD: &str = "1";

/// The two buttons, each with the key that answers it named explicitly.
///
/// 🚨 **Both keys are named rather than left to the kit's ladder.** Left alone, the kit
/// gives the first button Enter, which is the key people press to dismiss what they have
/// not read. Naming `y` leaves Enter answering nothing, and naming Escape on the second
/// keeps the way out where it has always been. `Button::keys` resolves these to exactly
/// `[y, esc]`, and a test pins that.
pub fn buttons() -> Vec<Button> {
    vec![
        Button::new(CLOSE_IT_LABEL).on_key(Key::Char('y')),
        Button::new(DO_NOTHING_LABEL).on_key(Key::Escape),
    ]
}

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
        &buttons(),
    );
    read(answered)
}

/// What the kit's answer means here.
///
/// 🔑 **Only an explicit "close it" acts.** `Answer::chose` is the kit's one call for
/// that, and it is used rather than a match so that a variant the kit adds later cannot
/// fall through to closing a pane. Everything else changes nothing, and says why: a
/// silent no-op after a keypress reads as a broken keybinding.
pub fn read(answered: dialog::Answer) -> (Answer, Option<String>) {
    if answered.chose(CLOSE_IT) {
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
        dialog::Answer::Chose(DO_NOTHING) => {
            format!("the confirmation was cancelled, {}", left_alone)
        }
        // CLOSE_IT never reaches here, because read() answers first. Any other index is
        // one this dialog has no button for, which the kit already refuses; it is spelled
        // out rather than left to a panic, because the failure direction is "do nothing".
        dialog::Answer::Chose(index) => format!(
            "the confirmation answered button {}, which is neither choice, {}",
            index, left_alone
        ),
        dialog::Answer::Unanswered(Unanswered::Unrecognised(word)) => format!(
            "the confirmation answered \"{}\", which is neither choice, {}",
            word, left_alone
        ),
        // Ctrl-C and a click land here since kit 0.5.0, as does closing the popup.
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

#[cfg(test)]
mod tests {
    use super::*;

    fn chose(index: usize) -> dialog::Answer {
        dialog::Answer::Chose(index)
    }

    fn unrecognised(word: &str) -> dialog::Answer {
        dialog::Answer::Unanswered(Unanswered::Unrecognised(word.to_string()))
    }

    #[test]
    fn the_two_buttons_map_to_the_two_answers() {
        assert_eq!(read(chose(CLOSE_IT)).0, Answer::CloseIt);
        assert_eq!(read(chose(DO_NOTHING)).0, Answer::DoNothing);
    }

    #[test]
    fn the_buttons_resolve_to_y_and_escape_and_leave_enter_answering_nothing() {
        // 🚨 Left to the kit's ladder, the first button takes Enter. Naming `y` is what
        // keeps the destructive answer off the key people press to dismiss things.
        assert_eq!(Button::keys(&buttons()), vec![Key::Char('y'), Key::Escape]);
        assert_eq!(buttons()[CLOSE_IT].label, CLOSE_IT_LABEL);
        assert_eq!(buttons()[DO_NOTHING].label, DO_NOTHING_LABEL);
    }

    #[test]
    fn the_words_the_popup_writes_are_the_indexes_the_kit_reads_back() {
        // The kit matches an answer by rebuilding `index.to_string()`, so any other
        // spelling is unrecognised and a "close it" would silently change nothing.
        assert_eq!(CLOSE_IT_WORD, CLOSE_IT.to_string());
        assert_eq!(DO_NOTHING_WORD, DO_NOTHING.to_string());
        assert_ne!(CLOSE_IT_WORD, DO_NOTHING_WORD);
        assert_ne!(CLOSE_IT_WORD, dialog::DISMISSED_WORD);
        assert_ne!(DO_NOTHING_WORD, dialog::DISMISSED_WORD);
    }

    #[test]
    fn the_word_the_third_answer_used_is_no_longer_acted_on() {
        // `keep` used to mean "keep the agent and build around it". A popup left over
        // from an older build, or anything else still sending it, must change nothing
        // rather than fall through to destroying the pane.
        assert_eq!(read(unrecognised("keep")).0, Answer::DoNothing);
    }

    #[test]
    fn an_answer_in_the_old_kits_format_changes_nothing() {
        // 🚨 Kit 0.4.4's popup wrote `primary` and `cancel`. Since 0.5.0 the kit reads
        // those as unrecognised, and a popup left over from the previous build must not
        // close a pane by writing the word that used to mean "close it".
        for word in ["primary", "cancel"] {
            let (answer, note) = read(unrecognised(word));
            assert_eq!(answer, Answer::DoNothing, "{} acted", word);
            assert!(note.unwrap().contains("neither choice"), "{}", word);
        }
    }

    #[test]
    fn ctrl_c_and_a_click_arrive_as_dismissed_and_change_nothing() {
        // Since kit 0.5.0 Ctrl-C answers no button, and neither does a click here. Both
        // reach the waiting side as Dismissed, which has to mean "leave the tab alone".
        let (answer, note) = read(dialog::Answer::Unanswered(Unanswered::Dismissed));
        assert_eq!(answer, Answer::DoNothing);
        assert!(note.unwrap().contains("dismissed"));
    }

    #[test]
    fn only_the_exact_close_it_index_closes_a_pane() {
        // The safety property in one place. Every one of these would otherwise be
        // able to close a pane running an agent, whose work cannot be recovered.
        for outcome in [
            chose(DO_NOTHING),
            chose(2),
            chose(usize::MAX),
            unrecognised("keep"),
            unrecognised(""),
            unrecognised("maybe"),
            unrecognised("primary"),
            unrecognised("PRIMARY"),
            unrecognised("y"),
            unrecognised("yes"),
            unrecognised("00"),
            dialog::Answer::Unanswered(Unanswered::Dismissed),
            dialog::Answer::Unanswered(Unanswered::NeverShown),
            dialog::Answer::Unanswered(Unanswered::TimedOut),
            dialog::Answer::Unanswered(Unanswered::Failed("refused".to_string())),
            dialog::Answer::Unanswered(Unanswered::Busy(Explained::Unreachable(
                "no socket".to_string(),
            ))),
        ] {
            assert_ne!(read(outcome.clone()).0, Answer::CloseIt, "{:?}", outcome);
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
            unrecognised("maybe"),
            unrecognised(""),
        ] {
            assert_eq!(read(outcome).0, Answer::DoNothing);
        }
    }

    #[test]
    fn an_acted_on_answer_is_silent_and_every_other_ending_explains_itself() {
        // A silent no-op after a keypress reads as a broken keybinding.
        assert_eq!(read(chose(CLOSE_IT)).1, None);
        assert!(read(chose(DO_NOTHING)).1.unwrap().contains("cancelled"));
        assert!(read(chose(7)).1.unwrap().contains("neither choice"));
        assert!(read(unrecognised("maybe"))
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
}
