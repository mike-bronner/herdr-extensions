//! Offering a newer release to a GitHub install, over herdr-plugin-kit's `update` module.
//!
//! The kit answers values and never prompts, so this file is where the plugin decides
//! how to ask. Mike's decisions of 2026-09-23 are the whole shape of it:
//!
//! - **A layout the user started** (the `apply` action or a keybinding) offers the update
//!   in a dialog, after the layout is built.
//! - **The automatic worktree run** adds one line to its existing summary toast, and
//!   **never opens a popup**: that hook exists to lay out a new space.
//! - **A declined offer is asked again after 24 hours.** The toast and the dialog keep
//!   separate records, so a toast does not silence the dialog it points the user to.
//!
//! # 🚨 A local install is never offered anything, and never written to
//!
//! A linked working tree is how Mike runs this plugin, and a reinstall would replace it
//! with a published copy. So the kit's [`kit::lookup`] is the one door: it answers `None`
//! for anything that is not a GitHub install, and for a `plugin_root` that is not an
//! absolute path. Then no check is spawned, no file is read or written, and no question
//! is asked. The kit refuses a local install three more times on its own (`check`,
//! `offer`, `apply`), which is defence in depth rather than the guard this plugin relies
//! on.
//!
//! # Where the files live, and what a reinstall does to them
//!
//! Inside the install's own `plugin_root`, in [`STATE_DIR`], because every entry point
//! can reach it: an event hook is handed neither `HERDR_PLUGIN_STATE_DIR` nor
//! `HERDR_BIN_PATH`, but every run already holds the socket, and `plugin.list` names the
//! root. That was Mike's call. Only a managed install reaches this code, so a linked
//! working tree never receives these files.
//!
//! ✅ The kit measured (SCOPE.md §8.2.1) that `plugin install --ref` empties the install
//! directory and reuses the path. So an accepted update deletes all four files, and that
//! is correct: an absent result means nothing to offer, an absent stamp means the next
//! check is due, and an absent offer record means "never offered". Nothing here treats a
//! missing file as an error.
//!
//! # The check never runs in the foreground
//!
//! It is a network call bounded at ten seconds, so a launch that is due spawns this
//! same binary as `--check-update`, detached, and the answer is offered at a later
//! launch. Mike rejected a foreground check because it would stall a layout.

use std::time::{Duration, SystemTime};

use herdr_plugin_kit::api::client::Client;
use herdr_plugin_kit::api::generated::InstalledPluginInfo;
use herdr_plugin_kit::dialog::{self, Button, Dialog, Key, State, Unanswered};
use herdr_plugin_kit::update::{self as kit, Available, Files, Installer};

use crate::api::PLUGIN_ID;

/// How long between checks, and how long a shown or declined offer stays quiet.
pub const INTERVAL: Duration = kit::DEFAULT_INTERVAL;

/// The directory under `plugin_root` that holds the four files.
pub const STATE_DIR: &str = ".agent-layout-update";

/// The dialog's offer record, `offered-dialog`, named apart from the toast's so that a
/// toast pointing the user to the dialog does not silence it.
const DIALOG: &str = "dialog";

/// The toast's offer record, `offered-toast`.
const TOAST: &str = "toast";

/// The line the automatic run adds to its summary toast, when an offer is due there.
///
/// Reading it records nothing. [`toast_shown`] records it once Herdr says it was shown.
pub fn toast_line(plugin: &InstalledPluginInfo, files: &Files, now: SystemTime) -> Option<String> {
    let offered = files.offered(TOAST)?;
    let update = kit::offer(plugin, &files.result(), &offered, now, INTERVAL)?;
    Some(format!(
        "agent-layout {} is available (you have {}). Update from \"Apply agent layout\", or run: herdr {}",
        update.tag,
        update.installed,
        install_command(&update)
    ))
}

/// Records that the toast carrying the offer was shown.
pub fn toast_shown(files: &Files, now: SystemTime) {
    if let Some(offered) = files.offered(TOAST) {
        kit::record_offer(&offered, now);
    }
}

/// The `herdr` arguments that apply `update`, as the kit would run them.
fn install_command(update: &Available) -> String {
    let (owner, repo) = update
        .repository
        .split_once('/')
        .unwrap_or((update.repository.as_str(), ""));
    kit::install_arguments(owner, repo, &update.tag).join(" ")
}

/// Where "update" sits in the offer's buttons.
pub const UPDATE: usize = 0;

/// The offer's two buttons.
///
/// ⚠️ **`u` rather than Enter.** Applying reinstalls the plugin from GitHub, and a
/// stray Enter should not do that to somebody who was typing. Escape is "not now".
pub fn buttons(update: &Available) -> Vec<Button> {
    vec![
        Button::new(&format!("update to {}", update.tag)).on_key(Key::Char('u')),
        Button::new("not now").on_key(Key::Escape),
    ]
}

/// Offers the saved update in a dialog, after a layout the user started.
///
/// Asks nothing, and records nothing, when:
///
/// - no offer is due (none saved, stale, or within 24h of the last one shown), or
/// - `herdr` is `None`: without `HERDR_BIN_PATH` an update cannot be applied, and asking
///   a question whose yes cannot be honoured is worse than waiting for a run that can.
///
/// Answers the sentence to report, or `None` for nothing worth saying.
pub fn offer_in_dialog(
    client: &Client,
    plugin: &InstalledPluginInfo,
    files: &Files,
    now: SystemTime,
    herdr: Option<&str>,
) -> Option<String> {
    let herdr = herdr.filter(|path| !path.is_empty())?;
    let offered = files.offered(DIALOG)?;
    let update = kit::offer(plugin, &files.result(), &offered, now, INTERVAL)?;
    let answered = dialog::ask(
        &mut client.clone(),
        PLUGIN_ID,
        &Dialog::new(
            State::Info,
            "Update agent-layout?",
            &format!(
                "agent-layout {} is available. You have {}.",
                update.tag, update.installed
            ),
        ),
        &buttons(&update),
    );
    settle(
        answered,
        plugin,
        &update,
        files,
        now,
        &mut kit::HerdrInstaller::at(herdr),
    )
}

/// What an answer to the offer means, and the one place it is acted on.
///
/// 🔑 **The offer record is written when the question reached the user**: a button was
/// chosen, the popup was dismissed, or it went unanswered. A question that was never
/// shown (busy, failed, never started) records nothing, so the next run asks again.
/// Only an explicit "update" applies.
pub fn settle(
    answered: dialog::Answer,
    plugin: &InstalledPluginInfo,
    update: &Available,
    files: &Files,
    now: SystemTime,
    installer: &mut impl Installer,
) -> Option<String> {
    let shown = !matches!(
        answered,
        dialog::Answer::Unanswered(
            Unanswered::Busy(_) | Unanswered::Failed(_) | Unanswered::NeverShown
        )
    );
    if let (true, Some(offered)) = (shown, files.offered(DIALOG)) {
        kit::record_offer(&offered, now);
    }
    if !answered.chose(UPDATE) {
        return None;
    }
    Some(match kit::apply(plugin, update, installer) {
        Ok(()) => format!(
            "updated agent-layout to {}; it takes effect from the next run",
            update.tag
        ),
        Err(why) => format!("could not update agent-layout to {}: {}", update.tag, why),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use herdr_plugin_kit::api::generated::{PluginSourceInfo, PluginSourceKind};
    use std::path::{Path, PathBuf};

    struct Recorder(Vec<(String, String, String)>, Result<(), String>);

    impl Installer for Recorder {
        fn install(&mut self, owner: &str, repo: &str, tag: &str) -> Result<(), String> {
            self.0.push((owner.into(), repo.into(), tag.into()));
            self.1.clone()
        }
    }

    fn plugin(kind: PluginSourceKind, root: &str) -> InstalledPluginInfo {
        let mut plugin: InstalledPluginInfo = serde_json::from_value(serde_json::json!({
            "enabled": true, "manifest_path": "", "name": "Agentic Panes Layout",
            "plugin_id": PLUGIN_ID, "plugin_root": root, "version": "0.5.0"
        }))
        .unwrap();
        plugin.source = PluginSourceInfo {
            kind,
            owner: Some("mike-bronner".into()),
            repo: Some("herdr-plugin-agentic-panes-layout".into()),
            ..PluginSourceInfo::default()
        };
        plugin
    }

    fn update() -> Available {
        Available {
            installed: "0.5.0".into(),
            tag: "0.6.0".into(),
            repository: "mike-bronner/herdr-plugin-agentic-panes-layout".into(),
        }
    }

    struct Dir(PathBuf);
    impl Dir {
        fn new(name: &str) -> Dir {
            let path = PathBuf::from(format!(
                "/private/tmp/agent-layout-u{}-{}",
                std::process::id(),
                name
            ));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Dir(path)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// 🚨 **The names on disk are installed users' saved state.** The kit builds the
    /// paths, and this pins that they are still the ones 0.5.0 wrote, so a rename in
    /// either place cannot silently drop a saved result or restart an interval.
    #[test]
    fn the_files_keep_the_names_installs_already_hold() {
        let files = Files::under(Path::new("/root"), STATE_DIR).unwrap();
        let dir = Path::new("/root/.agent-layout-update");
        assert_eq!(files.stamp(), dir.join("checked"));
        assert_eq!(files.result(), dir.join("available.json"));
        assert_eq!(files.offered(DIALOG), Some(dir.join("offered-dialog")));
        assert_eq!(files.offered(TOAST), Some(dir.join("offered-toast")));
    }

    #[test]
    fn only_an_explicit_update_applies_and_it_passes_the_tag() {
        let dir = Dir::new("apply");
        let files = Files::under(&dir.0, STATE_DIR).unwrap();
        let mut installer = Recorder(Vec::new(), Ok(()));
        let note = settle(
            dialog::Answer::Chose(UPDATE),
            &plugin(PluginSourceKind::Github, "/x"),
            &update(),
            &files,
            SystemTime::now(),
            &mut installer,
        );
        assert_eq!(
            installer.0,
            vec![(
                "mike-bronner".to_string(),
                "herdr-plugin-agentic-panes-layout".to_string(),
                "0.6.0".to_string()
            )]
        );
        assert!(note.unwrap().contains("updated agent-layout to 0.6.0"));
        assert!(files.offered(DIALOG).unwrap().exists());
    }

    #[test]
    fn every_other_answer_applies_nothing() {
        for answered in [
            dialog::Answer::Chose(1),
            dialog::Answer::Chose(2),
            dialog::Answer::Unanswered(Unanswered::Dismissed),
            dialog::Answer::Unanswered(Unanswered::TimedOut),
            dialog::Answer::Unanswered(Unanswered::Unrecognised("0 ".into())),
            dialog::Answer::Unanswered(Unanswered::NeverShown),
            dialog::Answer::Unanswered(Unanswered::Failed("x".into())),
        ] {
            let dir = Dir::new("decline");
            let mut installer = Recorder(Vec::new(), Ok(()));
            let note = settle(
                answered.clone(),
                &plugin(PluginSourceKind::Github, "/x"),
                &update(),
                &Files::under(&dir.0, STATE_DIR).unwrap(),
                SystemTime::now(),
                &mut installer,
            );
            assert!(installer.0.is_empty(), "{:?} applied", answered);
            assert_eq!(note, None, "{:?}", answered);
        }
    }

    #[test]
    fn a_shown_question_is_recorded_and_an_unshown_one_is_not() {
        use herdr_plugin_kit::dialog::Explained;
        for (answered, recorded) in [
            (dialog::Answer::Chose(1), true),
            (dialog::Answer::Unanswered(Unanswered::Dismissed), true),
            (dialog::Answer::Unanswered(Unanswered::TimedOut), true),
            (
                dialog::Answer::Unanswered(Unanswered::Unrecognised("x".into())),
                true,
            ),
            (dialog::Answer::Unanswered(Unanswered::NeverShown), false),
            (
                dialog::Answer::Unanswered(Unanswered::Failed("x".into())),
                false,
            ),
            (
                dialog::Answer::Unanswered(Unanswered::Busy(Explained::Unreachable("x".into()))),
                false,
            ),
        ] {
            let dir = Dir::new("record");
            let files = Files::under(&dir.0, STATE_DIR).unwrap();
            settle(
                answered.clone(),
                &plugin(PluginSourceKind::Github, "/x"),
                &update(),
                &files,
                SystemTime::now(),
                &mut Recorder(Vec::new(), Ok(())),
            );
            assert_eq!(
                files.offered(DIALOG).unwrap().exists(),
                recorded,
                "{:?}",
                answered
            );
        }
    }

    #[test]
    fn a_failed_install_says_so() {
        let dir = Dir::new("fail");
        let note = settle(
            dialog::Answer::Chose(UPDATE),
            &plugin(PluginSourceKind::Github, "/x"),
            &update(),
            &Files::under(&dir.0, STATE_DIR).unwrap(),
            SystemTime::now(),
            &mut Recorder(Vec::new(), Err("refused".into())),
        );
        assert!(note.unwrap().contains("could not update"));
    }

    #[test]
    fn a_local_install_is_never_reinstalled_even_when_update_is_chosen() {
        // Defence in depth: the kit's `lookup` already stops a local install reaching here.
        let dir = Dir::new("local");
        let mut installer = Recorder(Vec::new(), Ok(()));
        settle(
            dialog::Answer::Chose(UPDATE),
            &plugin(PluginSourceKind::Local, "/x"),
            &update(),
            &Files::under(&dir.0, STATE_DIR).unwrap(),
            SystemTime::now(),
            &mut installer,
        );
        assert!(installer.0.is_empty());
    }

    #[test]
    fn the_offer_is_keyed_u_and_escape_and_leaves_enter_answering_nothing() {
        assert_eq!(
            Button::keys(&buttons(&update())),
            vec![Key::Char('u'), Key::Escape]
        );
    }

    #[test]
    fn the_toast_line_names_the_tag_and_the_pinned_install_command() {
        let dir = Dir::new("toast");
        let files = Files::under(&dir.0, STATE_DIR).unwrap();
        std::fs::create_dir_all(files.result().parent().unwrap()).unwrap();
        std::fs::write(files.result(), serde_json::to_string(&update()).unwrap()).unwrap();
        let line = toast_line(
            &plugin(PluginSourceKind::Github, "/x"),
            &files,
            SystemTime::now(),
        )
        .unwrap();
        assert!(line.contains("0.6.0 is available"), "{}", line);
        assert!(
            line.contains(
                "herdr plugin install mike-bronner/herdr-plugin-agentic-panes-layout --ref 0.6.0"
            ),
            "{}",
            line
        );
    }
}
