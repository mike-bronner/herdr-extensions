//! The update offer, driven through the real binary against the stub server.
//!
//! 🚨 **No test here reaches the network.** The release check shells out to `curl`, found
//! on `PATH`, so every test that could start a check puts a fake `curl` first on `PATH`.
//! It prints a canned release document and records that it ran. The apply step runs
//! `HERDR_BIN_PATH`, which is a fake `herdr` that records its arguments.

mod support;

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use support::*;

const OWNER: &str = "mike-bronner";
const REPO: &str = "herdr-plugin-agentic-panes-layout";

/// A plugin install under test: its root, and a fake `curl` and `herdr` beside it.
struct Install {
    dir: TempDir,
}

impl Install {
    /// `latest` is the tag the fake GitHub answers with, or `None` for a refusal.
    fn new(latest: Option<&str>) -> Install {
        let dir = TempDir::new();
        std::fs::create_dir_all(dir.join("root")).unwrap();
        std::fs::create_dir_all(dir.join("bin")).unwrap();
        let curl_log = dir.join("curl.log");
        let body = match latest {
            Some(tag) => format!("printf '%s' '{{\"tag_name\":\"{}\"}}'\n", tag),
            None => "echo 'HTTP 403' >&2\nexit 22\n".to_string(),
        };
        script(
            &dir.join("bin/curl"),
            &format!("echo called >> '{}'\n{}", curl_log.display(), body),
        );
        script(
            &dir.join("bin/herdr"),
            &format!(
                "for a in \"$@\"; do printf '%s\\n' \"$a\"; done >> '{}'\n",
                dir.join("herdr.log").display()
            ),
        );
        Install { dir }
    }

    fn root(&self) -> PathBuf {
        self.dir.join("root")
    }

    fn state(&self, name: &str) -> PathBuf {
        self.root().join(".agent-layout-update").join(name)
    }

    fn record(&self, kind: &str, version: &str) -> Value {
        json!({
            "enabled": true,
            "manifest_path": self.root().join("herdr-plugin.toml"),
            "name": "Agentic Panes Layout",
            "plugin_id": "mikebronner.agentic-panes-layout",
            "plugin_root": self.root(),
            "version": version,
            "source": {"kind": kind, "owner": OWNER, "repo": REPO}
        })
    }

    fn github(&self) -> Value {
        self.record("github", "0.5.0")
    }

    fn local(&self) -> Value {
        self.record("local", "0.5.0")
    }

    /// A saved result, as the detached check would have written it.
    fn found(&self, installed: &str, tag: &str) {
        std::fs::create_dir_all(self.root().join(".agent-layout-update")).unwrap();
        std::fs::write(
            self.state("available.json"),
            json!({"installed": installed, "tag": tag,
                   "repository": format!("{}/{}", OWNER, REPO)})
            .to_string(),
        )
        .unwrap();
        // A fresh stamp, so no run in the test starts a check of its own.
        self.stamp("checked", now_secs());
    }

    fn stamp(&self, name: &str, secs: u64) {
        std::fs::create_dir_all(self.root().join(".agent-layout-update")).unwrap();
        std::fs::write(self.state(name), format!("{}\n", secs)).unwrap();
    }

    fn curl_ran(&self) -> bool {
        self.dir.join("curl.log").exists()
    }

    fn herdr_args(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.join("herdr.log"))
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect()
    }

    fn path(&self) -> String {
        format!("{}:{}", self.dir.join("bin").display(), LAUNCHD_PATH)
    }

    fn herdr(&self) -> String {
        self.dir.join("bin/herdr").display().to_string()
    }

    /// A run the user started, with `HERDR_BIN_PATH` set.
    fn user_run(&self, stub: &Stub) -> Run {
        run_with_env(
            stub,
            &[],
            None,
            &[("PATH", &self.path()), ("HERDR_BIN_PATH", &self.herdr())],
        )
    }

    /// The automatic worktree run.
    fn event_run(&self, stub: &Stub) -> Run {
        run_with_env(
            stub,
            &["--from-event"],
            None,
            &[
                ("PATH", &self.path()),
                (
                    "HERDR_PLUGIN_EVENT_JSON",
                    r#"{"data":{"workspace":{"workspace_id":"w9"}}}"#,
                ),
            ],
        )
    }

    /// The entries under the install root, sorted.
    fn root_entries(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(self.root())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        names
    }
}

fn script(path: &Path, body: &str) {
    use std::os::unix::fs::PermissionsExt;
    std::fs::write(path, format!("#!/bin/sh\n{}", body)).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn wait_for(path: &Path) -> bool {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(15) {
        if path.exists() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

/// Every `plugin.pane.open` for the dialog entrypoint, which is where an offer would go.
fn dialogs(stub: &Stub) -> Vec<Value> {
    stub.params_for("plugin.pane.open")
        .into_iter()
        .filter(|p| p["entrypoint"] == json!("dialog"))
        .collect()
}

fn toasts(stub: &Stub) -> Vec<String> {
    stub.params_for("notification.show")
        .iter()
        .filter_map(|p| p["body"].as_str().map(str::to_string))
        .collect()
}

// ---------------------------------------------------------------------------
// A local install is never offered anything, and never written to.
// ---------------------------------------------------------------------------

#[test]
fn a_local_install_gets_no_check_no_offer_and_no_file() {
    // 🚨 A linked working tree is how Mike runs this plugin. A result planted as if a
    // check had found something must still be ignored, and nothing may be written into
    // the tree or spawned against GitHub.
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    // A stamp two days old, so a check would be due if a local install could start one.
    install.stamp("checked", now_secs() - 2 * 24 * 60 * 60);
    let before = install.root_entries();
    let snapshot = || {
        let mut files: Vec<(String, String)> =
            std::fs::read_dir(install.root().join(".agent-layout-update"))
                .unwrap()
                .filter_map(|e| e.ok())
                .map(|e| {
                    (
                        e.file_name().to_string_lossy().to_string(),
                        std::fs::read_to_string(e.path()).unwrap_or_default(),
                    )
                })
                .collect();
        files.sort();
        files
    };
    let planted = snapshot();

    let stub = Stub::start(Script::default().installed(install.local()).answers("0"));
    let run = install.user_run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);
    let stub_events = Stub::start(Script::default().installed(install.local()).toasts_shown());
    install.event_run(&stub_events);

    // Long enough for a detached check to have written its stamp, had one started.
    std::thread::sleep(Duration::from_millis(1500));
    assert!(dialogs(&stub).is_empty(), "{:?}", dialogs(&stub));
    assert!(
        install.herdr_args().is_empty(),
        "{:?}",
        install.herdr_args()
    );
    assert!(!install.curl_ran(), "a local install must not ask GitHub");
    assert!(
        toasts(&stub_events)
            .iter()
            .all(|t| !t.contains("available")),
        "{:?}",
        toasts(&stub_events)
    );
    assert_eq!(install.root_entries(), before);
    assert_eq!(
        snapshot(),
        planted,
        "nothing may be written into a local install"
    );
}

#[test]
fn a_local_install_with_no_state_stays_without_any() {
    // The ordinary case: a linked working tree that has never had an update file. It must
    // still have none after both kinds of run, and GitHub must never be asked.
    let install = Install::new(Some("0.6.0"));
    let stub = Stub::start(Script::default().installed(install.local()));
    install.user_run(&stub);
    install.event_run(&stub);
    std::thread::sleep(Duration::from_millis(1500));
    assert!(
        install.root_entries().is_empty(),
        "{:?}",
        install.root_entries()
    );
    assert!(!install.curl_ran());
}

#[test]
fn an_unreadable_install_record_fails_closed() {
    // plugin.list refused: no check, no offer, and the layout still succeeds.
    let install = Install::new(Some("0.6.0"));
    let stub = Stub::start(Script::default().answers("0"));
    let run = install.user_run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);
    std::thread::sleep(Duration::from_millis(1000));
    assert!(!install.curl_ran());
    assert!(dialogs(&stub).is_empty());
    assert!(
        !stub.applies().is_empty(),
        "the layout itself must still happen"
    );
}

#[test]
fn a_record_without_a_root_fails_closed() {
    let install = Install::new(Some("0.6.0"));
    let mut record = install.github();
    record["plugin_root"] = json!("");
    let stub = Stub::start(Script::default().installed(record).answers("0"));
    let run = install.user_run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);
    std::thread::sleep(Duration::from_millis(1000));
    assert!(!install.curl_ran());
    assert!(dialogs(&stub).is_empty());
}

// ---------------------------------------------------------------------------
// The check.
// ---------------------------------------------------------------------------

#[test]
fn a_due_run_starts_a_detached_check_that_saves_what_it_found() {
    let install = Install::new(Some("0.6.0"));
    let stub = Stub::start(Script::default().installed(install.github()));
    let run = install.event_run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert!(
        wait_for(&install.state("available.json")),
        "the detached check never saved a result"
    );
    let saved: Value =
        serde_json::from_str(&std::fs::read_to_string(install.state("available.json")).unwrap())
            .unwrap();
    assert_eq!(saved["tag"], json!("0.6.0"));
    assert_eq!(saved["installed"], json!("0.5.0"));
    assert!(install.state("checked").exists());
}

#[test]
fn a_run_inside_the_interval_starts_no_check() {
    let install = Install::new(Some("0.6.0"));
    install.stamp("checked", now_secs());
    let stub = Stub::start(Script::default().installed(install.github()));
    install.event_run(&stub);
    std::thread::sleep(Duration::from_millis(1500));
    assert!(!install.curl_ran(), "a check ran inside the interval");
    // The kit's own check would also refuse, so the discriminating fact is that no
    // detached process was started at all: one would ask `plugin.list` a second time.
    assert_eq!(
        stub.params_for("plugin.list").len(),
        1,
        "a check process was spawned inside the interval"
    );
}

#[test]
fn a_due_run_spawns_exactly_one_check_process() {
    // The counterpart of the test above, so its count of one is a real observation.
    let install = Install::new(Some("0.6.0"));
    let stub = Stub::start(Script::default().installed(install.github()));
    install.event_run(&stub);
    assert!(wait_for(&install.state("checked")));
    let started = Instant::now();
    while stub.params_for("plugin.list").len() < 2 && started.elapsed() < Duration::from_secs(10) {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(stub.params_for("plugin.list").len(), 2);
}

#[test]
fn a_refused_check_clears_an_older_result() {
    // A 403 is not "up to date", and it is not a reason to keep offering an old answer.
    let install = Install::new(None);
    install.found("0.5.0", "0.6.0");
    install.stamp("checked", now_secs() - 2 * 24 * 60 * 60);
    let stub = Stub::start(Script::default().installed(install.github()));
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_agent-layout"))
        .arg("--check-update")
        .env_clear()
        .env("PATH", install.path())
        .env("HERDR_SOCKET_PATH", stub.socket())
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(0));
    assert!(install.curl_ran());
    assert!(!install.state("available.json").exists());
}

#[test]
fn only_a_strictly_newer_release_is_saved_for_an_offer() {
    // The comparison is the kit's (0.5.1, SemVer precedence), and this plugin adds none.
    // Pinned end to end because the README promises it: the same release behind a `v`,
    // an older release, and a tag that is not a version are never offered.
    for (latest, saved) in [
        ("0.6.0", true),
        ("v0.6.0", true),
        ("v0.5.0", false),
        ("0.5.0", false),
        ("0.4.9", false),
        ("latest", false),
    ] {
        let install = Install::new(Some(latest));
        let stub = Stub::start(Script::default().installed(install.github()));
        let out = std::process::Command::new(env!("CARGO_BIN_EXE_agent-layout"))
            .arg("--check-update")
            .env_clear()
            .env("PATH", install.path())
            .env("HERDR_SOCKET_PATH", stub.socket())
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(0), "{}", latest);
        assert!(install.curl_ran(), "{}", latest);
        assert_eq!(
            install.state("available.json").exists(),
            saved,
            "latest {}",
            latest
        );
    }
}

#[test]
fn the_check_flag_is_refused_twice_like_any_other() {
    let stub = Stub::start(Script::default());
    let run = run(&stub, &["--check-update", "--check-update"], None);
    assert_eq!(run.status, 1);
    assert!(run.says("given more than once"), "{}", run.stderr);
}

// ---------------------------------------------------------------------------
// The dialog, on a run the user started.
// ---------------------------------------------------------------------------

#[test]
fn a_user_run_offers_the_update_and_applies_it_with_ref() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(Script::default().installed(install.github()).answers("0"));
    let run = install.user_run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);

    let asked = dialogs(&stub);
    assert_eq!(asked.len(), 1, "{:?}", asked);
    assert!(
        asked[0]["env"]["HERDR_PLUGIN_DIALOG_BODY"]
            .as_str()
            .unwrap()
            .contains("0.6.0"),
        "{}",
        asked[0]
    );
    assert_eq!(
        install.herdr_args(),
        vec![
            "plugin",
            "install",
            "mike-bronner/herdr-plugin-agentic-panes-layout",
            "--ref",
            "0.6.0",
            "--yes"
        ]
    );
    assert!(run.says("updated agent-layout to 0.6.0"), "{}", run.stderr);
}

#[test]
fn the_offer_comes_after_the_layout() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(Script::default().installed(install.github()).answers("1"));
    install.user_run(&stub);
    let methods = stub.methods();
    let applied = methods.iter().rposition(|m| m == "layout.apply").unwrap();
    let asked = methods
        .iter()
        .position(|m| m == "plugin.pane.open")
        .unwrap();
    assert!(applied < asked, "{:?}", methods);
}

#[test]
fn a_declined_offer_waits_a_day_and_is_then_asked_again() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");

    let first = Stub::start(Script::default().installed(install.github()).answers("1"));
    install.user_run(&first);
    assert_eq!(dialogs(&first).len(), 1);
    assert!(
        install.herdr_args().is_empty(),
        "declining must apply nothing"
    );
    assert!(install.state("offered-dialog").exists());

    let second = Stub::start(Script::default().installed(install.github()).answers("1"));
    install.user_run(&second);
    assert!(dialogs(&second).is_empty(), "asked again inside 24h");

    install.stamp("offered-dialog", now_secs() - 24 * 60 * 60 - 60);
    let third = Stub::start(Script::default().installed(install.github()).answers("1"));
    install.user_run(&third);
    assert_eq!(dialogs(&third).len(), 1, "not asked again after 24h");
}

#[test]
fn a_dismissed_offer_applies_nothing_and_counts_as_shown() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(
        Script::default()
            .installed(install.github())
            .answers(DISMISSED),
    );
    install.user_run(&stub);
    assert!(install.herdr_args().is_empty());
    assert!(install.state("offered-dialog").exists());
}

#[test]
fn a_busy_popup_records_nothing_so_the_next_run_asks() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(
        Script::default()
            .installed(install.github())
            .failing("plugin.pane.open", "ui_busy"),
    );
    install.user_run(&stub);
    assert!(install.herdr_args().is_empty());
    assert!(!install.state("offered-dialog").exists());
}

#[test]
fn without_herdr_bin_path_nothing_is_offered_or_recorded() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(Script::default().installed(install.github()).answers("0"));
    run_with_env(&stub, &[], None, &[("PATH", &install.path())]);
    assert!(dialogs(&stub).is_empty());
    assert!(!install.state("offered-dialog").exists());
}

#[test]
fn an_issues_popup_in_the_same_run_takes_precedence() {
    // One popup at a time: the offer waits for a run that is not already showing one.
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let dir = TempDir::new();
    let root = config_root_with(&dir, "unknown_key = 1\n");
    let stub = Stub::start(Script::default().installed(install.github()).answers("0"));
    run_with_env(
        &stub,
        &[],
        Some(root.as_path()),
        &[
            ("PATH", &install.path()),
            ("HERDR_BIN_PATH", &install.herdr()),
        ],
    );
    let opened: Vec<Value> = stub.params_for("plugin.pane.open");
    assert!(
        opened.iter().any(|p| p["entrypoint"] == json!("issues")),
        "the fixture must really open the issues popup: {:?}",
        opened
    );
    assert!(dialogs(&stub).is_empty(), "{:?}", dialogs(&stub));
    assert!(!install.state("offered-dialog").exists());
}

#[test]
fn a_fresh_install_with_no_files_offers_nothing() {
    // After an accepted update the install directory is emptied. No result means no offer,
    // and the just-installed version must not be offered to itself.
    let install = Install::new(Some("0.6.0"));
    install.stamp("checked", now_secs());
    let stub = Stub::start(
        Script::default()
            .installed(install.record("github", "0.6.0"))
            .answers("0"),
    );
    let run = install.user_run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert!(dialogs(&stub).is_empty());
}

#[test]
fn a_result_found_against_an_older_version_is_not_offered() {
    // The plugin was upgraded since the check, so the saved answer describes an install
    // that no longer exists.
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(
        Script::default()
            .installed(install.record("github", "0.6.0"))
            .answers("0"),
    );
    install.user_run(&stub);
    assert!(dialogs(&stub).is_empty());
    assert!(install.herdr_args().is_empty());
}

// ---------------------------------------------------------------------------
// The toast line, on the automatic run.
// ---------------------------------------------------------------------------

#[test]
fn an_event_run_never_opens_a_popup_and_adds_one_line_to_its_summary() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(
        Script::default()
            .installed(install.github())
            .answers("0")
            .toasts_shown(),
    );
    let run = install.event_run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert!(
        stub.params_for("plugin.pane.open").is_empty(),
        "an event run opened a popup"
    );
    assert!(install.herdr_args().is_empty());
    let summary: Vec<String> = toasts(&stub)
        .into_iter()
        .filter(|t| t.contains("layout \""))
        .collect();
    assert_eq!(summary.len(), 1, "{:?}", toasts(&stub));
    let lines: Vec<&str> = summary[0].lines().collect();
    assert_eq!(lines.len(), 2, "{:?}", lines);
    assert!(lines[1].contains("0.6.0 is available"), "{}", lines[1]);
    assert!(lines[1].contains("--ref 0.6.0"), "{}", lines[1]);
    assert!(install.state("offered-toast").exists());
    assert!(
        !install.state("offered-dialog").exists(),
        "the toast must not silence the dialog"
    );
}

#[test]
fn an_event_run_opens_no_popup_even_when_it_could_apply_an_update() {
    // 🚨 Herdr hands an event hook no HERDR_BIN_PATH today, which alone would stop the
    // dialog. That is an accident of the launch contract, not the rule: the worktree hook
    // exists to lay out a new space, and it never opens a popup whatever it is handed.
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(Script::default().installed(install.github()).answers("0"));
    run_with_env(
        &stub,
        &["--from-event"],
        None,
        &[
            ("PATH", &install.path()),
            ("HERDR_BIN_PATH", &install.herdr()),
            (
                "HERDR_PLUGIN_EVENT_JSON",
                r#"{"data":{"workspace":{"workspace_id":"w9"}}}"#,
            ),
        ],
    );
    assert!(
        stub.params_for("plugin.pane.open").is_empty(),
        "{:?}",
        stub.params_for("plugin.pane.open")
    );
    assert!(install.herdr_args().is_empty());
    assert!(!install.state("offered-dialog").exists());
}

#[test]
fn a_shown_toast_line_waits_a_day_and_does_not_silence_the_dialog() {
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let first = Stub::start(Script::default().installed(install.github()).toasts_shown());
    install.event_run(&first);
    assert!(toasts(&first).iter().any(|t| t.contains("available")));

    let second = Stub::start(Script::default().installed(install.github()).toasts_shown());
    install.event_run(&second);
    assert!(
        toasts(&second).iter().all(|t| !t.contains("available")),
        "{:?}",
        toasts(&second)
    );

    // The dialog keeps its own record, so a run the user starts still asks.
    let asked = Stub::start(Script::default().installed(install.github()).answers("1"));
    install.user_run(&asked);
    assert_eq!(dialogs(&asked).len(), 1);
}

#[test]
fn a_toast_herdr_did_not_show_is_not_recorded() {
    // no_foreground_client: nobody saw the line, so the next event run carries it again.
    let install = Install::new(Some("0.6.0"));
    install.found("0.5.0", "0.6.0");
    let stub = Stub::start(Script::default().installed(install.github()));
    install.event_run(&stub);
    assert!(toasts(&stub).iter().any(|t| t.contains("available")));
    assert!(!install.state("offered-toast").exists());
}
