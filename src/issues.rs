//! Showing config problems in a popup pane this plugin styles itself.
//!
//! **Why not a toast.** `notification.show` is the only toast API, and three measured
//! limits make it the wrong shape for a list of config problems.
//!
//! - **No severity.** Herdr hardcodes every API-originated notification to one kind,
//!   so a plugin cannot style an error differently from a success.
//! - **One at a time.** Only one toast is live, and the next answers `Busy`.
//! - **A rate limit**, on top of that. This plugin used to loop every diagnostic
//!   through a toast, so at best the first one appeared.
//!
//! A pane sidesteps all three: our own terminal, our own colours, every issue in one
//! place, no rate limit and no queue.
//!
//! **A fourth reason used to be given here and it was wrong.** This said that under
//! `ui.toast.delivery = "system"` every call answered `no_foreground_client`, so the
//! toast never rendered at all. That came from an isolated server with **no UI client
//! attached**, and the absent client was the cause rather than the setting. Measured
//! against Mike's live server on 2026-09-10, with that setting unchanged on disk, the
//! same call answers `shown: true`. The three limits above are the real argument and
//! they were measured separately.
//!
//! **It never gates the layout.** The panes are built first and this is opened
//! afterwards, without waiting. A cosmetic warning must not make somebody wait on a
//! dialog to get their workspace.
//!
//! # What came from the kit, and the one thing that did not
//!
//! The kit's `report` module was promoted from this file, and this module now takes back
//! everything about it that two plugins have to agree on: the entrypoint name, the two
//! environment variables, the popup's width and height, and the transport that opens it.
//! One definition, shared, so the pane a plugin opens and the pane its manifest declares
//! cannot drift apart.
//!
//! 🚨 **`report::send`'s routing policy is the exception, and it is a behaviour
//! difference rather than a preference.** That function sends a toast first and opens the
//! pane only when Herdr's delivery reason says nothing was shown. On a machine where the
//! toast lands — the ordinary case — the pane would never open, and a list of config
//! problems would arrive as a one-line toast saying how many there are. That is the
//! failure this module was built to end: the plugin used to say a broken config was
//! wrong and never say what was wrong with it, and the three limits above are why a toast
//! cannot carry the list. So the toast and the pane are both sent, every time there is
//! something to report.
//!
//! ✅ **What `report::send` was right about is taken.** The toast's delivery reason is
//! read rather than discarded, which is the defect that module exists to fix.

use std::path::PathBuf;

use herdr_plugin_kit::api::client::Client;
use herdr_plugin_kit::api::generated::{
    NotificationShowReason, PluginPaneOpenParams, PluginPanePlacement, PopupSize, PopupSizeString,
};
use herdr_plugin_kit::env::Environment;
use herdr_plugin_kit::report;
use herdr_plugin_kit::surface::Transport;

use crate::api::{self, PLUGIN_ID};

/// The pane entrypoint this plugin declares for its issue reports.
///
/// Re-exported from the kit rather than restated. The kit fixes the convention so two
/// plugins cannot name the same pane two ways, and each plugin declares the matching
/// `[[panes]]` entry, which a crate cannot supply.
pub const PANE_ENTRYPOINT: &str = report::ENTRYPOINT;

/// Where the problems were written, for the popup to read.
pub const ISSUES_VAR: &str = report::FILE_VAR;

/// What the report is about, for the popup to head the list with.
pub const HEADING_VAR: &str = report::HEADING_VAR;

/// Open the issues popup and send one toast pointing at it. Returns without waiting.
///
/// The toast is one per run, never one per diagnostic. Measured on 0.9.0: a second toast
/// answers `Busy`, and there is a rate limit on top of that, so the old per-diagnostic
/// loop could never have shown more than its first item. The popup carries the detail;
/// the toast is the nudge that something is wrong.
///
/// Failure to open the pane is deliberately quiet: stderr already carries every
/// diagnostic, and a message about not being able to show messages helps nobody. The
/// toast's delivery reason is handed back so the caller can say whether even the nudge
/// landed.
///
/// `opened` says whether Herdr accepted the popup. The update offer reads it: only one
/// popup can be open at a time, so an offer asked while this one is up could only ever
/// answer busy.
pub fn show(
    client: &Client,
    workspace_label: &str,
    heading: &str,
    diagnostics: &[String],
) -> Option<Shown> {
    if diagnostics.is_empty() {
        return None;
    }

    let toast = api::notify(client, &summary(workspace_label, diagnostics.len()));

    let opened = match write_issues(diagnostics) {
        Some(path) => client
            .clone()
            .open_pane(open_params(heading, &path.to_string_lossy()))
            .is_ok(),
        None => false,
    };
    Some(Shown { toast, opened })
}

/// What became of one report: the toast's delivery reason, and whether the popup opened.
#[derive(Debug)]
pub struct Shown {
    pub toast: Result<NotificationShowReason, String>,
    pub opened: bool,
}

/// The toast's one line. It says how many and where the detail is, and nothing else,
/// because one line is all a toast has.
pub fn summary(workspace_label: &str, problems: usize) -> String {
    format!(
        "{}: {} problem{} in your config; see the popup",
        workspace_label,
        problems,
        match problems {
            1 => "",
            _ => "s",
        }
    )
}

/// The `plugin.pane.open` request, built from the kit's own conventions.
///
/// ⚠️ The placement is `popup` and `workspace_id` is unset, both following what the kit
/// measured against a live Herdr on 2026-09-11: sending `workspace_id` with a popup
/// placement is refused outright, and with it unset the popup is visible only in the
/// workspace that opened it.
fn open_params(heading: &str, path: &str) -> PluginPaneOpenParams {
    let mut env = std::collections::HashMap::new();
    env.insert(HEADING_VAR.to_string(), heading.to_string());
    env.insert(ISSUES_VAR.to_string(), path.to_string());

    PluginPaneOpenParams {
        cwd: None,
        direction: None,
        entrypoint: PANE_ENTRYPOINT.to_string(),
        env,
        focus: true,
        height: popup_size(report::HEIGHT),
        placement: Some(PluginPanePlacement::Popup),
        plugin_id: PLUGIN_ID.to_string(),
        target_pane_id: None,
        width: popup_size(report::WIDTH),
        workspace_id: None,
    }
}

/// Builds a percentage size, or nothing when the text is not one.
///
/// The schema constrains these to `^(100|[1-9][0-9]?)%$`, so a malformed value cannot be
/// represented. Answering `None` drops the size rather than the whole request.
fn popup_size(percent: &str) -> Option<PopupSize> {
    PopupSizeString::try_from(percent)
        .ok()
        .map(PopupSize::String)
}

/// Unique per call, not merely per process.
///
/// Keyed on the pid alone, every call in a process shared one directory. That was a
/// real race rather than a tidiness point: it made the test suite fail about one run
/// in four, and pids are reused over time, so a file leaked by a popup that never ran
/// could be read by a later process that inherited the number.
static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// The file the popup reads. The popup removes it, since this side does not wait.
///
/// Only ever called with a non-empty slice: `show` returns before this when there is
/// nothing to report, because the common case is a good config and it must cost no
/// file, no pane and no process.
///
/// ⚠️ **A directory per call rather than the kit's bare file, because this popup cleans
/// up after itself.** The kit's `report` never removes its file, since nothing there
/// knows when the popup has finished reading it. This plugin's `--issues` half does know:
/// it reads the file and then removes it and the directory around it.
fn write_issues(diagnostics: &[String]) -> Option<PathBuf> {
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let dir =
        std::env::temp_dir().join(format!("agent-layout-issues-{}-{}", std::process::id(), n));
    std::fs::create_dir_all(&dir).ok()?;
    let path = dir.join("issues");
    // One diagnostic per line. They are single-line by construction; the join is
    // defensive so a future multi-line one cannot silently become two issues.
    let body = diagnostics
        .iter()
        .map(|d| d.replace('\n', " "))
        .collect::<Vec<_>>()
        .join("\n");
    std::fs::write(&path, body).ok()?;
    Some(path)
}

const BOLD: &str = "\x1b[1m";
const DIM: &str = "\x1b[2m";
const RED: &str = "\x1b[31m";
const YELLOW: &str = "\x1b[33m";
const RESET: &str = "\x1b[0m";

/// The `--issues` side: render the problems and wait for any key.
///
/// Colours are plain ANSI on purpose. Herdr's theme setting can be `terminal`, meaning
/// it follows the host palette rather than applying one of its own, so basic ANSI is
/// what blends in. Nothing here needs 256 colours or truecolor.
///
/// ⚠️ **The kit has no popup half for a report, so this one stays.** `report` writes the
/// file and asks Herdr for a pane; what the pane draws is the plugin's own, because the
/// content is the plugin's own.
pub fn run_popup(env: &Environment) -> Result<(), String> {
    let path = env
        .get(ISSUES_VAR)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("{} is not set; nothing to show", ISSUES_VAR))?
        .to_string();
    let heading = env
        .get(HEADING_VAR)
        .filter(|value| !value.is_empty())
        .unwrap_or("agent layout")
        .to_string();
    let body = std::fs::read_to_string(&path)
        .map_err(|e| format!("cannot read the issues from {}: {}", path, e))?;
    // This side owns the file, because the side that wrote it did not wait.
    let _ = std::fs::remove_file(&path);
    if let Some(dir) = std::path::Path::new(&path).parent() {
        let _ = std::fs::remove_dir(dir);
    }

    let issues: Vec<&str> = body.lines().filter(|l| !l.trim().is_empty()).collect();

    println!(
        "{}{}agent layout: {} problem{} in your config{}",
        BOLD,
        RED,
        issues.len(),
        if issues.len() == 1 { "" } else { "s" },
        RESET
    );
    println!("{}{}{}", DIM, heading, RESET);
    println!();
    for issue in &issues {
        println!("{}•{} {}", YELLOW, RESET, issue);
        println!();
    }
    println!(
        "{}The layout was still applied. Run `agent-layout --check` to see it in full.{}",
        DIM, RESET
    );
    println!("{}Press any key to dismiss.{}", DIM, RESET);
    use std::io::Write;
    let _ = std::io::stdout().flush();

    wait_for_any_key();
    Ok(())
}

/// Any key. There is nothing to decide here, so there is nothing to choose between.
fn wait_for_any_key() {
    use crossterm::event::{read, Event, KeyEventKind};
    use crossterm::terminal::{disable_raw_mode, enable_raw_mode};

    if enable_raw_mode().is_ok() {
        loop {
            match read() {
                // A press, not a release: some terminals send both, and a release from
                // the keystroke that opened the pane would dismiss it instantly.
                Ok(Event::Key(k)) if k.kind == KeyEventKind::Press => break,
                Ok(_) => continue,
                Err(_) => break,
            }
        }
        let _ = disable_raw_mode();
        return;
    }

    // No terminal to read a key from, which is what a test harness looks like. Reading
    // a line keeps the popup answerable rather than making it hang.
    let mut typed = String::new();
    let _ = std::io::stdin().read_line(&mut typed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_diagnostic_stays_one_line() {
        // The popup renders one bullet per line, so a diagnostic containing a newline
        // would silently split into two issues and inflate the count.
        let path = write_issues(&["one\ntwo".to_string(), "three".to_string()]).unwrap();
        let body = std::fs::read_to_string(&path).unwrap();
        assert_eq!(body.lines().count(), 2, "{:?}", body);
        assert!(body.starts_with("one two"), "{:?}", body);
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn two_calls_never_share_a_file() {
        // They used to. The directory was keyed on the process id alone, so every call
        // in a process wrote to one path, and the suite failed about one run in four
        // when two tests overlapped. Pids are also reused over time, so a leaked file
        // could be read by a later process that inherited the number.
        let first = write_issues(&["first".to_string()]).unwrap();
        let second = write_issues(&["second".to_string()]).unwrap();
        assert_ne!(first, second);
        assert_eq!(std::fs::read_to_string(&first).unwrap(), "first");
        assert_eq!(std::fs::read_to_string(&second).unwrap(), "second");
        for p in [first, second] {
            let _ = std::fs::remove_file(&p);
            if let Some(d) = p.parent() {
                let _ = std::fs::remove_dir(d);
            }
        }
    }

    #[test]
    fn the_pane_request_carries_the_kits_conventions_rather_than_this_plugins_own() {
        // A drift between what this opens and what the kit's `report` declares would put
        // two names on one pane, and the manifest can only declare one of them.
        let params = open_params("/some/agent-layout.toml", "/tmp/issues");
        assert_eq!(params.entrypoint, report::ENTRYPOINT);
        assert_eq!(params.plugin_id, PLUGIN_ID);
        assert_eq!(params.placement, Some(PluginPanePlacement::Popup));
        assert_eq!(
            params.env.get(report::HEADING_VAR).map(String::as_str),
            Some("/some/agent-layout.toml")
        );
        assert_eq!(
            params.env.get(report::FILE_VAR).map(String::as_str),
            Some("/tmp/issues")
        );
        assert_eq!(params.workspace_id, None);
    }

    #[test]
    fn both_popup_sizes_are_shapes_the_schema_accepts() {
        // A size the schema refuses is dropped rather than failing the request, so a
        // broken one would silently unsize every report instead of reddening.
        assert!(popup_size(report::WIDTH).is_some());
        assert!(popup_size(report::HEIGHT).is_some());
        assert!(popup_size("120%").is_none());
    }

    #[test]
    fn one_problem_is_not_described_as_plural() {
        assert!(summary("proj", 1).contains("1 problem in"));
        assert!(summary("proj", 2).contains("2 problems in"));
    }

    #[test]
    fn the_toast_points_at_the_popup_rather_than_carrying_the_list() {
        // One line is all a toast has, and the three measured limits are why the list
        // cannot travel this way at all.
        let line = summary("proj one", 4);
        assert!(line.contains("proj one"), "{}", line);
        assert!(line.contains("popup"), "{}", line);
    }
}
