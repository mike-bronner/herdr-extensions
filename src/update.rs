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
//! with a published copy. So [`managed`] is the one door: it answers `None` for anything
//! that is not a GitHub install, and then no check is spawned, no file is read or
//! written, and no question is asked. The kit refuses a local install three more times
//! on its own (`check`, `offer`, `apply`), which is defence in depth rather than the
//! guard this plugin relies on.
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

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use herdr_plugin_kit::api::client::Client;
use herdr_plugin_kit::api::generated::InstalledPluginInfo;
use herdr_plugin_kit::dialog::{self, Button, Dialog, Key, State, Unanswered};
use herdr_plugin_kit::update::{self as kit, Available, Installer};

use crate::api::PLUGIN_ID;

/// How long between checks, and how long a shown or declined offer stays quiet.
pub const INTERVAL: Duration = kit::DEFAULT_INTERVAL;

/// The directory under `plugin_root` that holds the four files.
pub const STATE_DIR: &str = ".agent-layout-update";

/// The flag the detached check runs under.
pub const CHECK_FLAG: &str = "--check-update";

/// The four files, each with exactly one writer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Files {
    /// When a check was last attempted. Written by the kit's `check`.
    pub stamp: PathBuf,
    /// The update the last check found, if any. Written by `check_and_save`.
    pub result: PathBuf,
    /// When the dialog last showed an offer.
    pub offered_dialog: PathBuf,
    /// When the toast last carried an offer.
    pub offered_toast: PathBuf,
}

impl Files {
    /// The files for an install rooted at `plugin_root`.
    pub fn under(plugin_root: &Path) -> Files {
        let dir = plugin_root.join(STATE_DIR);
        Files {
            stamp: dir.join("checked"),
            result: dir.join("available.json"),
            offered_dialog: dir.join("offered-dialog"),
            offered_toast: dir.join("offered-toast"),
        }
    }
}

/// The install record and its files, when this is an install the plugin may update.
///
/// 🚨 **The one door, and it fails closed.** `None` for a local install, for a record
/// Herdr could not give, and for a record with no `plugin_root`. Every caller asks this
/// first and does nothing at all on `None`.
pub fn managed(installed: Option<InstalledPluginInfo>) -> Option<(InstalledPluginInfo, Files)> {
    let plugin = installed?;
    if !kit::is_managed(&plugin) || plugin.plugin_root.trim().is_empty() {
        return None;
    }
    let files = Files::under(Path::new(&plugin.plugin_root));
    Some((plugin, files))
}

/// Reads this plugin's install record, and answers `None` on any failure to read it.
pub fn lookup(client: &Client) -> Option<(InstalledPluginInfo, Files)> {
    managed(crate::api::installed(client).ok().flatten())
}

/// Starts the detached check when one is due, and never waits for it.
///
/// ⚠️ A failure to spawn is ignored: the worst case is that a later launch tries again.
pub fn spawn_check_if_due(files: &Files, now: SystemTime) {
    if !kit::due(&files.stamp, now, INTERVAL) {
        return;
    }
    let Ok(me) = std::env::current_exe() else {
        return;
    };
    let mut command = std::process::Command::new(me);
    command
        .arg(CHECK_FLAG)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    // Its own process group, so the check outlives a hook whose group Herdr ends.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let _ = command.spawn();
}

/// The `--check-update` side: ask GitHub, and keep the answer for a later launch.
///
/// Silent by design. Nobody is watching a detached process, so what it learned is the
/// result file, and the one line on stderr is for `herdr plugin log list`.
pub fn run_check(client: &Client, now: SystemTime) {
    let Some((plugin, files)) = lookup(client) else {
        return;
    };
    let decision = kit::check_and_save(
        &plugin,
        &files.stamp,
        &files.result,
        now,
        INTERVAL,
        &kit::CurlReleases::default(),
    );
    eprintln!("agent-layout: update check: {:?}", decision);
}

/// The line the automatic run adds to its summary toast, when an offer is due there.
///
/// Reading it records nothing. [`toast_shown`] records it once Herdr says it was shown.
pub fn toast_line(plugin: &InstalledPluginInfo, files: &Files, now: SystemTime) -> Option<String> {
    let update = kit::offer(plugin, &files.result, &files.offered_toast, now, INTERVAL)?;
    Some(format!(
        "agent-layout {} is available (you have {}). Update from \"Apply agent layout\", or run: herdr {}",
        update.tag,
        update.installed,
        install_command(&update)
    ))
}

/// Records that the toast carrying the offer was shown.
pub fn toast_shown(files: &Files, now: SystemTime) {
    kit::record_offer(&files.offered_toast, now);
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
    let update = kit::offer(plugin, &files.result, &files.offered_dialog, now, INTERVAL)?;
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
    if shown {
        kit::record_offer(&files.offered_dialog, now);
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

    #[test]
    fn only_a_github_install_with_a_root_is_managed() {
        assert!(managed(Some(plugin(PluginSourceKind::Github, "/x"))).is_some());
        assert!(managed(Some(plugin(PluginSourceKind::Local, "/x"))).is_none());
        assert!(managed(Some(plugin(PluginSourceKind::Github, ""))).is_none());
        assert!(managed(Some(plugin(PluginSourceKind::Github, "  "))).is_none());
        assert!(managed(None).is_none());
    }

    #[test]
    fn the_files_live_under_the_install_root() {
        let files = Files::under(Path::new("/root"));
        for path in [
            &files.stamp,
            &files.result,
            &files.offered_dialog,
            &files.offered_toast,
        ] {
            assert!(path.starts_with("/root/.agent-layout-update"), "{:?}", path);
        }
        // Four files, four writers: a shared one would let one overwrite another.
        let all: std::collections::HashSet<&PathBuf> = [
            &files.stamp,
            &files.result,
            &files.offered_dialog,
            &files.offered_toast,
        ]
        .into_iter()
        .collect();
        assert_eq!(all.len(), 4);
    }

    #[test]
    fn only_an_explicit_update_applies_and_it_passes_the_tag() {
        let dir = Dir::new("apply");
        let files = Files::under(&dir.0);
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
        assert!(files.offered_dialog.exists());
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
                &Files::under(&dir.0),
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
            let files = Files::under(&dir.0);
            settle(
                answered.clone(),
                &plugin(PluginSourceKind::Github, "/x"),
                &update(),
                &files,
                SystemTime::now(),
                &mut Recorder(Vec::new(), Ok(())),
            );
            assert_eq!(files.offered_dialog.exists(), recorded, "{:?}", answered);
        }
    }

    #[test]
    fn a_failed_install_says_so() {
        let dir = Dir::new("fail");
        let note = settle(
            dialog::Answer::Chose(UPDATE),
            &plugin(PluginSourceKind::Github, "/x"),
            &update(),
            &Files::under(&dir.0),
            SystemTime::now(),
            &mut Recorder(Vec::new(), Err("refused".into())),
        );
        assert!(note.unwrap().contains("could not update"));
    }

    #[test]
    fn a_local_install_is_never_reinstalled_even_when_update_is_chosen() {
        // Defence in depth: `managed` already stops a local install reaching here.
        let dir = Dir::new("local");
        let mut installer = Recorder(Vec::new(), Ok(()));
        settle(
            dialog::Answer::Chose(UPDATE),
            &plugin(PluginSourceKind::Local, "/x"),
            &update(),
            &Files::under(&dir.0),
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
        let files = Files::under(&dir.0);
        std::fs::create_dir_all(files.result.parent().unwrap()).unwrap();
        std::fs::write(&files.result, serde_json::to_string(&update()).unwrap()).unwrap();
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
