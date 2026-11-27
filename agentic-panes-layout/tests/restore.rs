mod support;

use std::cell::Cell;
use std::fs::File;
use std::process::Command;
use std::time::Duration;

use agent_layout::config::{Layout, Pane, Tab};
use agent_layout::restore::{self, Note, Pacing, Readiness, Sent, Target};
use herdr_plugin_kit::api::client::{Client, Socket};
use herdr_plugin_kit::api::generated::{PaneInfo, PaneLayoutSnapshot, PaneProcessInfo, TabInfo};
use serde_json::{json, Value};
use support::*;

const CONFIG: &str = r#"
default = "dev"

[[layouts.dev.tabs]]
name = "agent"

[[layouts.dev.tabs.panes]]
agent = "claude"

[[layouts.dev.tabs.panes]]
command = "reviewr --watch"
split = "right"
label = "review"

[[layouts.dev.tabs.panes]]
split = "down"
label = "shell"
"#;

const CLIENT: (u16, u16) = (222, 58);

fn restored_panes() -> Value {
    json!({"type": "pane_list", "panes": [
        {"pane_id": "p1", "tab_id": "t1", "cwd": "/tmp/proj", "agent": "claude",
         "scroll": {"viewport_rows": 56, "offset_from_bottom": 0, "max_offset_from_bottom": 0}},
        {"pane_id": "p2", "tab_id": "t1", "cwd": "/tmp/proj", "label": "review",
         "scroll": {"viewport_rows": 27, "offset_from_bottom": 0, "max_offset_from_bottom": 0}},
        {"pane_id": "p3", "tab_id": "t1", "cwd": "/tmp/proj", "label": "shell",
         "scroll": {"viewport_rows": 15, "offset_from_bottom": 0, "max_offset_from_bottom": 0}}]})
}

fn restored() -> Script {
    Script {
        panes: restored_panes(),
        tabs: tabs_labelled(&["agent"]),
        ..Script::default()
    }
}

fn sized(pid: u32) -> Script {
    restored()
        .layouts(vec![pane_layout(CLIENT, "p2", 29)])
        .processes(vec![idle_shell(pid)])
}

fn server_for(dir: &TempDir) -> FakeServer {
    let root = config_root_with(dir, CONFIG);
    let state = dir.join("state");
    FakeServer::start(
        &["--restore"],
        &root,
        &[("HERDR_PLUGIN_STATE_DIR", state.to_str().unwrap())],
    )
}

fn restore_run(stub: &Stub, dir: &TempDir) -> Run {
    server_for(dir).run(stub)
}

fn write_record(dir: &TempDir, record: &str) {
    std::fs::create_dir_all(dir.join("state")).unwrap();
    std::fs::write(dir.join("state").join("restore-sent.json"), record).unwrap();
}

fn record_file(dir: &TempDir) -> Value {
    let text = std::fs::read_to_string(dir.join("state").join("restore-sent.json")).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn sends(stub: &Stub) -> Vec<(String, String)> {
    stub.params_for("pane.send_input")
        .iter()
        .map(|p| {
            (
                p["pane_id"].as_str().unwrap_or("").to_string(),
                p["text"].as_str().unwrap_or("").to_string(),
            )
        })
        .collect()
}

fn calls_before_the_send(stub: &Stub, method: &str) -> usize {
    stub.methods()
        .iter()
        .take_while(|m| m.as_str() != "pane.send_input")
        .filter(|m| m.as_str() == method)
        .count()
}

fn toasts(stub: &Stub) -> Vec<String> {
    stub.params_for("notification.show")
        .iter()
        .map(|p| p["body"].as_str().unwrap_or("").to_string())
        .collect()
}

#[test]
fn a_restored_command_pane_runs_its_command_once_a_client_has_sized_it() {
    let dir = TempDir::new();
    let mut server = server_for(&dir);
    let stub = Stub::start(sized(server.shell()));
    let run = server.run(&stub);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert_eq!(
        sends(&stub),
        vec![("p2".to_string(), "reviewr --watch".to_string())]
    );
    assert!(run.says("started \"reviewr --watch\""), "{}", run.stderr);
    assert_eq!(toasts(&stub).len(), 1, "{}", run.stderr);
}

#[test]
fn a_second_pass_on_the_same_shell_sends_nothing_and_raises_no_toast() {
    let dir = TempDir::new();
    let mut server = server_for(&dir);
    let stub = Stub::start(sized(server.shell()));
    let first = server.run(&stub);
    assert_eq!(sends(&stub).len(), 1, "{}", first.stderr);
    let toasted = toasts(&stub).len();

    let second = server.run(&stub);
    assert_eq!(second.status, 0, "{}", second.stderr);
    assert_eq!(sends(&stub).len(), 1, "{}", second.stderr);
    assert!(
        second.says(&format!(
            "its shell {} already received \"reviewr --watch\"",
            server.shell()
        )),
        "{}",
        second.stderr
    );
    assert_eq!(toasts(&stub).len(), toasted, "{}", second.stderr);
}

#[test]
fn a_shell_older_than_the_server_running_the_pass_gets_no_input() {
    let stub = Stub::start(sized(std::process::id()));
    let dir = TempDir::new();
    let run = restore_run(&stub, &dir);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert!(sends(&stub).is_empty(), "{}", run.stderr);
    assert!(
        run.says("was not started by this Herdr server"),
        "{}",
        run.stderr
    );
    assert!(toasts(&stub).is_empty(), "{}", run.stderr);
    assert!(stub.params_for("pane.layout").is_empty(), "{}", run.stderr);
}

#[test]
fn a_failure_still_raises_a_toast() {
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(CLIENT, "p2", 29)])
            .failing("pane.process_info", "internal_error"),
    );
    let dir = TempDir::new();
    let run = restore_run(&stub, &dir);
    assert!(sends(&stub).is_empty(), "{}", run.stderr);
    let toasts = toasts(&stub);
    assert_eq!(toasts.len(), 1, "{}", run.stderr);
    assert!(
        toasts[0].contains("its processes could not be read"),
        "{:?}",
        toasts
    );
}

#[test]
fn an_unreadable_send_record_stops_the_pass_before_any_call() {
    let stub = Stub::start(sized(500));
    let dir = TempDir::new();
    write_record(&dir, "p2 500");
    let run = restore_run(&stub, &dir);
    assert_eq!(run.status, 1, "{}", run.stderr);
    assert!(run.says("is not a send record"), "{}", run.stderr);
    assert_eq!(stub.methods(), vec!["notification.show".to_string()]);
}

#[test]
fn the_send_record_drops_panes_no_workspace_lists() {
    let stub = Stub::start(Script {
        tabs: tabs_labelled(&["work"]),
        ..restored()
    });
    let dir = TempDir::new();
    write_record(&dir, r#"{"p2": 500, "p9": 501}"#);
    let run = restore_run(&stub, &dir);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert_eq!(record_file(&dir), json!({"p2": 500}), "{}", run.stderr);
}

#[test]
fn the_send_record_keeps_every_pane_while_a_workspace_cannot_be_listed() {
    let stub = Stub::start(restored().failing("pane.list", "internal_error"));
    let dir = TempDir::new();
    write_record(&dir, r#"{"p2": 500, "p9": 501}"#);
    let run = restore_run(&stub, &dir);
    assert!(run.says("cannot list it"), "{}", run.stderr);
    assert_eq!(
        record_file(&dir),
        json!({"p2": 500, "p9": 501}),
        "{}",
        run.stderr
    );
}

#[test]
fn a_space_this_plugin_never_laid_out_is_not_touched() {
    let stub = Stub::start(Script {
        tabs: tabs_labelled(&["work"]),
        ..sized(500)
    });
    let dir = TempDir::new();
    let run = restore_run(&stub, &dir);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert!(stub.changing().is_empty(), "{:?}", stub.methods());
    assert!(stub.params_for("pane.layout").is_empty());
    assert!(
        run.says("no pane is waiting for its command"),
        "{}",
        run.stderr
    );
}

#[test]
fn a_second_pass_stops_while_the_first_holds_the_lock() {
    let stub = Stub::start(restored());
    let dir = TempDir::new();
    let state = dir.join("state");
    std::fs::create_dir_all(&state).unwrap();
    let held = File::create(state.join("restore.lock")).unwrap();
    held.lock().unwrap();
    let run = restore_run(&stub, &dir);
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert!(
        run.says("another pass is already waiting"),
        "{}",
        run.stderr
    );
    assert!(stub.methods().is_empty(), "{:?}", stub.methods());
}

#[test]
fn without_a_state_dir_the_pass_refuses_to_run() {
    let stub = Stub::start(sized(500));
    let dir = TempDir::new();
    let root = config_root_with(&dir, CONFIG);
    let run = FakeServer::start(&["--restore"], &root, &[]).run(&stub);
    assert_eq!(run.status, 1, "{}", run.stderr);
    assert!(
        run.says("HERDR_PLUGIN_STATE_DIR is not set"),
        "{}",
        run.stderr
    );
    assert!(stub.changing().is_empty(), "{:?}", stub.methods());
}

#[test]
fn a_pass_whose_parent_is_not_a_herdr_server_types_into_no_shell() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()));
    let dir = TempDir::new();
    let root = config_root_with(&dir, CONFIG);
    let state = dir.join("state");
    let run = run_with_env(
        &stub,
        &["--restore"],
        Some(&root),
        &[("HERDR_PLUGIN_STATE_DIR", state.to_str().unwrap())],
    );
    assert_eq!(run.status, 0, "{}", run.stderr);
    assert!(
        run.says(&format!(
            "its parent process {} is not a Herdr server",
            std::process::id()
        )),
        "{}",
        run.stderr
    );
    assert!(stub.methods().is_empty(), "{:?}", stub.methods());
    assert!(!state.join("restore.lock").exists());
}

#[test]
fn a_pass_whose_server_is_gone_types_into_no_shell() {
    let stub = Stub::start(sized(500));
    let dir = TempDir::new();
    let root = config_root_with(&dir, CONFIG);
    let said = dir.join("said");
    let status = Command::new("/bin/sh")
        .args([
            "-c",
            "( sleep 0.5; exec \"$0\" --restore ) >\"$1\" 2>&1 &",
            env!("CARGO_BIN_EXE_agent-layout"),
            said.to_str().unwrap(),
        ])
        .env_clear()
        .env("PATH", LAUNCHD_PATH)
        .env("HERDR_SOCKET_PATH", stub.socket())
        .env("HERDR_CONFIG_PATH", &root)
        .env("HERDR_PLUGIN_STATE_DIR", dir.join("state"))
        .status()
        .unwrap();
    assert!(status.success());
    let mut stderr = String::new();
    for _ in 0..100 {
        std::thread::sleep(Duration::from_millis(100));
        stderr = std::fs::read_to_string(&said).unwrap_or_default();
        if stderr.contains("restore:") {
            break;
        }
    }
    assert!(
        stderr.contains(
            "its parent is process 1 rather than the Herdr server that started it, \
             so it types into no shell"
        ),
        "{}",
        stderr
    );
    assert!(stub.methods().is_empty(), "{:?}", stub.methods());
}

#[test]
fn restore_takes_no_other_target() {
    for extra in [
        vec!["--workspace", "w9"],
        vec!["--from-event"],
        vec!["--agent-name", "x"],
    ] {
        let stub = Stub::start(restored());
        let mut args = vec!["--restore"];
        args.extend(extra);
        let run = run(&stub, &args, None);
        assert_eq!(run.status, 1, "{:?}: {}", args, run.stderr);
        assert!(run.says("takes no other target"), "{}", run.stderr);
        assert!(stub.changing().is_empty());
    }
}

fn quick() -> Pacing {
    Pacing {
        poll: Duration::from_millis(1),
        max_polls: 6,
        busy_polls: 3,
    }
}

fn target() -> Target {
    Target {
        workspace: "proj one".to_string(),
        pane_id: "p2".to_string(),
        label: "review".to_string(),
        command: "reviewr --watch".to_string(),
    }
}

fn client_for(stub: &Stub) -> Client {
    Client::new(Socket::at(stub.socket()), agent_layout::api::PLUGIN_ID)
}

fn record_in(dir: &TempDir) -> Sent {
    Sent::load(dir.join("restore-sent.json")).unwrap()
}

fn restore_with(stub: &Stub, dir: &TempDir, pacing: &Pacing) -> Vec<Note> {
    restore::run(
        &client_for(stub),
        vec![target()],
        pacing,
        &mut record_in(dir),
        std::process::id(),
        &|| Some(std::process::id()),
    )
}

fn restore_quickly(stub: &Stub, dir: &TempDir) -> Vec<Note> {
    restore_with(stub, dir, &quick())
}

#[test]
fn the_production_wait_gives_up_after_five_minutes() {
    let pacing = restore::PACING;
    assert_eq!(pacing.poll * pacing.max_polls, Duration::from_secs(300));
}

#[test]
fn the_give_up_names_the_whole_wait_in_seconds() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(restore::HEADLESS_AREA, "p2", 29)])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let pacing = Pacing {
        poll: Duration::from_millis(500),
        max_polls: 2,
        busy_polls: 3,
    };
    let notes = restore_with(&stub, &TempDir::new(), &pacing);
    assert_eq!(notes.len(), 1, "{:?}", notes);
    assert!(
        notes[0].text.contains("gave up after 1s with"),
        "{:?}",
        notes
    );
}

#[test]
fn nothing_is_sent_while_no_client_is_attached() {
    let shell = Shell::start();
    let headless = pane_layout(restore::HEADLESS_AREA, "p2", 29);
    let stub = Stub::start(
        restored()
            .layouts(vec![
                headless.clone(),
                headless.clone(),
                headless,
                pane_layout(CLIENT, "p2", 29),
            ])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert_eq!(sends(&stub).len(), 1, "{:?}", notes);
    assert_eq!(calls_before_the_send(&stub, "pane.layout"), 5);
}

#[test]
fn nothing_is_sent_until_the_pane_has_the_rows_its_layout_gives_it() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![
                pane_layout(CLIENT, "p2", 40),
                pane_layout(CLIENT, "p2", 40),
                pane_layout(CLIENT, "p2", 29),
            ])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert_eq!(sends(&stub).len(), 1, "{:?}", notes);
    assert_eq!(calls_before_the_send(&stub, "pane.layout"), 4);
}

#[test]
fn a_resize_between_idle_polls_starts_the_count_again() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![
                pane_layout(CLIENT, "p2", 29),
                pane_layout(CLIENT, "p2", 40),
                pane_layout(CLIENT, "p2", 29),
                pane_layout(CLIENT, "p2", 29),
            ])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert_eq!(sends(&stub).len(), 1, "{:?}", notes);
    assert_eq!(calls_before_the_send(&stub, "pane.layout"), 4);
}

#[test]
fn a_detach_between_idle_polls_starts_the_count_again() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![
                pane_layout(CLIENT, "p2", 29),
                pane_layout(restore::HEADLESS_AREA, "p2", 29),
                pane_layout(CLIENT, "p2", 29),
                pane_layout(CLIENT, "p2", 29),
            ])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert_eq!(sends(&stub).len(), 1, "{:?}", notes);
    assert_eq!(calls_before_the_send(&stub, "pane.layout"), 4);
}

#[test]
fn the_shell_has_to_be_idle_on_two_polls_in_a_row() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(CLIENT, "p2", 29)])
            .processes(vec![
                idle_shell(shell.pid()),
                running(shell.pid(), "mise"),
                idle_shell(shell.pid()),
                idle_shell(shell.pid()),
            ]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert_eq!(sends(&stub).len(), 1, "{:?}", notes);
    assert_eq!(calls_before_the_send(&stub, "pane.process_info"), 4);
}

#[test]
fn a_pane_already_running_its_command_is_left_alone_without_a_toast() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(CLIENT, "p2", 29)])
            .processes(vec![running(shell.pid(), "reviewr")]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert_eq!(
        notes,
        vec![Note {
            text: "proj one: pane p2 (\"review\") left alone, it is running reviewr rather \
                   than an idle shell"
                .to_string(),
            toast: false,
        }]
    );
}

#[test]
fn a_shell_the_server_did_not_start_gets_nothing_without_waiting_for_a_client() {
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(restore::HEADLESS_AREA, "p2", 29)])
            .processes(vec![idle_shell(std::process::id())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert!(stub.params_for("pane.layout").is_empty());
    assert_eq!(
        notes,
        vec![Note {
            text: format!(
                "proj one: pane p2 (\"review\") left alone, its shell {} was not started by \
                 this Herdr server",
                std::process::id()
            ),
            toast: false,
        }]
    );
}

#[test]
fn a_shell_whose_parent_cannot_be_read_gets_nothing_and_raises_a_toast() {
    let mut ended = Command::new("true").spawn().unwrap();
    ended.wait().unwrap();
    let stub = Stub::start(sized(ended.id()));
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert_eq!(notes.len(), 1, "{:?}", notes);
    assert!(
        notes[0].text.contains("the parent of its shell"),
        "{:?}",
        notes
    );
    assert!(notes[0].toast, "{:?}", notes);
}

#[test]
fn a_shell_that_already_received_the_command_gets_nothing_even_when_idle() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()));
    let dir = TempDir::new();
    std::fs::write(
        dir.join("restore-sent.json"),
        json!({"p2": shell.pid()}).to_string(),
    )
    .unwrap();
    let notes = restore_quickly(&stub, &dir);
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert_eq!(notes.len(), 1, "{:?}", notes);
    assert!(
        notes[0]
            .text
            .contains(&format!("its shell {} already received", shell.pid())),
        "{:?}",
        notes
    );
    assert!(!notes[0].toast, "{:?}", notes);
}

#[test]
fn a_new_shell_in_a_recorded_pane_gets_the_command_and_is_recorded() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()));
    let dir = TempDir::new();
    std::fs::write(
        dir.join("restore-sent.json"),
        json!({"p2": shell.pid() + 1}).to_string(),
    )
    .unwrap();
    let notes = restore_quickly(&stub, &dir);
    assert_eq!(
        sends(&stub),
        vec![("p2".to_string(), "reviewr --watch".to_string())],
        "{:?}",
        notes
    );
    assert!(notes[0].toast, "{:?}", notes);
    let record = record_in(&dir);
    assert!(record.received("p2", shell.pid()));
    assert!(!record.received("p2", shell.pid() + 1));
}

#[test]
fn nothing_is_sent_when_the_send_cannot_be_recorded() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()));
    let dir = TempDir::new();
    let mut unwritable = Sent::load(dir.join("missing").join("restore-sent.json")).unwrap();
    let notes = restore::run(
        &client_for(&stub),
        vec![target()],
        &quick(),
        &mut unwritable,
        std::process::id(),
        &|| Some(std::process::id()),
    );
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert!(
        notes[0]
            .text
            .contains("the send record could not be written"),
        "{:?}",
        notes
    );
    assert!(notes[0].toast, "{:?}", notes);
}

#[test]
fn a_send_that_fails_raises_a_toast_and_stays_recorded() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()).failing("pane.send_input", "internal_error"));
    let dir = TempDir::new();
    let notes = restore_quickly(&stub, &dir);
    assert_eq!(stub.params_for("pane.send_input").len(), 1, "{:?}", notes);
    assert_eq!(notes.len(), 1, "{:?}", notes);
    assert!(
        notes[0].text.contains("\"reviewr --watch\" would not run"),
        "{:?}",
        notes
    );
    assert!(notes[0].toast, "{:?}", notes);
    assert!(record_in(&dir).received("p2", shell.pid()));
}

#[test]
fn a_send_record_that_is_not_one_is_refused() {
    let dir = TempDir::new();
    std::fs::write(dir.join("restore-sent.json"), "p2 500").unwrap();
    let refused = Sent::load(dir.join("restore-sent.json")).err().unwrap();
    assert!(refused.contains("is not a send record"), "{}", refused);
}

fn review_pane(label: Option<&str>) -> Value {
    let mut pane = restored_panes()["panes"][1].clone();
    pane["label"] = json!(label);
    pane
}

#[test]
fn a_pane_that_lost_its_label_gets_no_input() {
    let stub = Stub::start(sized(500).pane_reads(vec![review_pane(None)]));
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert!(stub.params_for("pane.layout").is_empty());
    assert!(
        notes[0].text.contains("no longer carries that label"),
        "{:?}",
        notes
    );
    assert!(!notes[0].toast, "{:?}", notes);
}

#[test]
fn a_label_that_changes_partway_through_the_wait_ends_it() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .pane_reads(vec![
                review_pane(Some("review")),
                review_pane(Some("notes")),
                review_pane(Some("review")),
            ])
            .layouts(vec![
                pane_layout(restore::HEADLESS_AREA, "p2", 29),
                pane_layout(CLIENT, "p2", 29),
            ])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert_eq!(stub.params_for("pane.get").len(), 2);
    assert!(
        notes[0].text.contains("no longer carries that label"),
        "{:?}",
        notes
    );
}

#[test]
fn the_wait_is_bounded_and_says_why_it_gave_up() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(restore::HEADLESS_AREA, "p2", 29)])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty());
    assert_eq!(stub.params_for("pane.layout").len(), 6);
    assert_eq!(notes.len(), 1, "{:?}", notes);
    assert!(notes[0].text.contains("gave up"), "{:?}", notes);
    assert!(
        notes[0].text.contains("no UI client attached"),
        "{:?}",
        notes
    );
    assert!(notes[0].toast, "{:?}", notes);
}

#[test]
fn a_pane_that_never_reaches_its_size_gives_up_with_that_reason() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(CLIENT, "p2", 40)])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty());
    assert!(
        notes[0]
            .text
            .contains("not yet at the size its layout gives it"),
        "{:?}",
        notes
    );
}

fn quietly_gone(notes: &[Note]) {
    assert_eq!(
        notes,
        vec![Note {
            text: "proj one: pane p2 (\"review\") is gone".to_string(),
            toast: false,
        }]
    );
}

#[test]
fn a_pane_closed_before_its_read_ends_the_wait_without_a_toast() {
    let stub = Stub::start(Script {
        panes: json!({"type": "pane_list", "panes": []}),
        ..restored()
    });
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty());
    assert_eq!(stub.params_for("pane.get").len(), 1);
    quietly_gone(&notes);
}

#[test]
fn a_pane_closed_before_its_processes_are_read_ends_the_wait_without_a_toast() {
    let stub = Stub::start(sized(500).failing("pane.process_info", "pane_not_found"));
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty());
    quietly_gone(&notes);
}

#[test]
fn a_pane_closed_before_its_layout_is_read_ends_the_wait_without_a_toast() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()).failing("pane.layout", "pane_not_found"));
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty());
    assert_eq!(stub.params_for("pane.layout").len(), 1);
    quietly_gone(&notes);
}

#[test]
fn a_pane_closed_before_its_shell_parent_is_read_ends_the_wait_without_a_toast() {
    let mut ended = Command::new("true").spawn().unwrap();
    ended.wait().unwrap();
    let stub =
        Stub::start(sized(ended.id()).pane_reads(vec![review_pane(Some("review")), Value::Null]));
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty());
    assert_eq!(stub.params_for("pane.get").len(), 2);
    quietly_gone(&notes);
}

fn parent_that_moves_on_call(call: u32) -> impl Fn() -> Option<u32> {
    let calls = Cell::new(0);
    move || {
        calls.set(calls.get() + 1);
        Some(if calls.get() < call {
            std::process::id()
        } else {
            1
        })
    }
}

fn stop_note() -> Note {
    Note {
        text: format!(
            "its parent was the Herdr server {} and is now 1, so the pass stops and sends \
             nothing more",
            std::process::id()
        ),
        toast: false,
    }
}

fn unrestored(target: &Target) -> String {
    format!(
        "{}: pane {} (\"{}\") not restored: the pass stopped when its parent stopped being \
         the Herdr server it started under, so \"{}\" will not be sent",
        target.workspace, target.pane_id, target.label, target.command
    )
}

fn stopped(notes: &[Note]) {
    assert_eq!(
        notes,
        vec![
            stop_note(),
            Note {
                text: unrestored(&target()),
                toast: true,
            }
        ]
    );
}

#[test]
fn a_stop_names_only_the_panes_still_pending_in_one_toast() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(restore::HEADLESS_AREA, "p2", 29)])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let gone = Target {
        pane_id: "p9".to_string(),
        ..target()
    };
    let second = Target {
        label: "review".to_string(),
        command: "reviewr --once".to_string(),
        ..target()
    };
    let notes = restore::run(
        &client_for(&stub),
        vec![gone, target(), second.clone()],
        &quick(),
        &mut record_in(&TempDir::new()),
        std::process::id(),
        &parent_that_moves_on_call(2),
    );
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    let toasts: Vec<&Note> = notes.iter().filter(|n| n.toast).collect();
    assert_eq!(
        toasts,
        vec![&Note {
            text: format!("{}\n{}", unrestored(&target()), unrestored(&second)),
            toast: true,
        }]
    );
}

#[test]
fn a_stop_with_nothing_pending_raises_no_toast() {
    let stub = Stub::start(restored());
    let notes = restore::run(
        &client_for(&stub),
        Vec::new(),
        &quick(),
        &mut record_in(&TempDir::new()),
        std::process::id(),
        &|| Some(1),
    );
    assert_eq!(notes, vec![stop_note()]);
    assert!(stub.methods().is_empty(), "{:?}", stub.methods());
}

#[test]
fn a_parent_that_changes_just_before_the_send_ends_the_pass_unsent() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()));
    let dir = TempDir::new();
    let notes = restore::run(
        &client_for(&stub),
        vec![target()],
        &quick(),
        &mut record_in(&dir),
        std::process::id(),
        &parent_that_moves_on_call(3),
    );
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert!(!record_in(&dir).received("p2", shell.pid()));
    stopped(&notes);
}

#[test]
fn a_parent_that_changes_during_the_wait_ends_the_pass_at_once() {
    let shell = Shell::start();
    let stub = Stub::start(
        restored()
            .layouts(vec![pane_layout(restore::HEADLESS_AREA, "p2", 29)])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore::run(
        &client_for(&stub),
        vec![target()],
        &quick(),
        &mut record_in(&TempDir::new()),
        std::process::id(),
        &parent_that_moves_on_call(2),
    );
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert_eq!(stub.params_for("pane.layout").len(), 1);
    stopped(&notes);
}

#[test]
fn a_parent_that_cannot_be_read_ends_the_pass() {
    let shell = Shell::start();
    let stub = Stub::start(sized(shell.pid()));
    let notes = restore::run(
        &client_for(&stub),
        vec![target()],
        &quick(),
        &mut record_in(&TempDir::new()),
        std::process::id(),
        &|| None,
    );
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert_eq!(notes.len(), 2, "{:?}", notes);
    assert!(notes[0].text.contains("and cannot be read"), "{:?}", notes);
    assert_eq!(
        notes[1],
        Note {
            text: unrestored(&target()),
            toast: true,
        }
    );
}

#[test]
fn an_agent_that_turns_up_while_waiting_ends_the_wait_with_no_input() {
    let shell = Shell::start();
    let mut with_agent = review_pane(Some("review"));
    with_agent["agent"] = json!("claude");
    let stub = Stub::start(
        restored()
            .pane_reads(vec![review_pane(Some("review")), with_agent])
            .layouts(vec![
                pane_layout(restore::HEADLESS_AREA, "p2", 29),
                pane_layout(CLIENT, "p2", 29),
            ])
            .processes(vec![idle_shell(shell.pid())]),
    );
    let notes = restore_quickly(&stub, &TempDir::new());
    assert!(sends(&stub).is_empty(), "{:?}", notes);
    assert_eq!(stub.params_for("pane.get").len(), 2);
    assert_eq!(stub.params_for("pane.layout").len(), 1);
    assert!(notes[0].text.contains("an agent runs in it"), "{:?}", notes);
    assert!(!notes[0].toast, "{:?}", notes);
}

fn pane(value: Value) -> PaneInfo {
    let mut value = value;
    for (key, fallback) in [
        ("agent_status", json!("idle")),
        ("focused", json!(false)),
        ("revision", json!(1)),
        ("terminal_id", json!("term1")),
        ("workspace_id", json!("w9")),
    ] {
        value
            .as_object_mut()
            .unwrap()
            .entry(key)
            .or_insert(fallback);
    }
    serde_json::from_value(value).unwrap()
}

fn tab(id: &str, label: &str) -> TabInfo {
    serde_json::from_value(json!({"tab_id": id, "workspace_id": "w9", "label": label,
        "number": 1, "focused": false, "agent_status": "idle", "pane_count": 1}))
    .unwrap()
}

fn layout_pane(command: Option<&str>, label: Option<&str>) -> Pane {
    Pane {
        agent: None,
        command: command.map(str::to_string),
        split: None,
        ratio: None,
        label: label.map(str::to_string),
    }
}

fn one_tab(panes: Vec<Pane>) -> Layout {
    Layout {
        tabs: vec![Tab {
            name: "agent".to_string(),
            panes,
        }],
    }
}

fn labelled(id: &str, tab_id: &str, label: &str) -> PaneInfo {
    pane(json!({"pane_id": id, "tab_id": tab_id, "label": label}))
}

#[test]
fn targets_are_labelled_panes_of_a_layout_tab_whose_label_carries_a_command() {
    let layout = one_tab(vec![
        layout_pane(Some("reviewr"), Some("review")),
        layout_pane(None, Some("shell")),
        layout_pane(Some("lazygit"), None),
    ]);
    let tabs = [tab("t1", "agent"), tab("t2", "other")];
    let panes = [
        labelled("p1", "t1", "review"),
        labelled("p2", "t1", "shell"),
        pane(json!({"pane_id": "p3", "tab_id": "t1"})),
        labelled("p4", "t2", "review"),
    ];
    let found = restore::targets("proj", &layout, &tabs, &panes);
    assert_eq!(
        found,
        vec![Target {
            workspace: "proj".to_string(),
            pane_id: "p1".to_string(),
            label: "review".to_string(),
            command: "reviewr".to_string(),
        }]
    );
}

#[test]
fn a_label_two_command_panes_share_is_too_ambiguous_to_target() {
    let layout = one_tab(vec![
        layout_pane(Some("reviewr"), Some("review")),
        layout_pane(Some("lazygit"), Some("review")),
    ]);
    let panes = [labelled("p1", "t1", "review")];
    assert!(restore::targets("proj", &layout, &[tab("t1", "agent")], &panes).is_empty());
}

#[test]
fn a_pane_with_an_agent_is_never_a_target() {
    let layout = one_tab(vec![layout_pane(Some("reviewr"), Some("review"))]);
    let tabs = [tab("t1", "agent")];
    let with_agent = pane(json!({"pane_id": "p1", "tab_id": "t1", "label": "review",
                                 "agent": "claude"}));
    let with_session = pane(json!({"pane_id": "p2", "tab_id": "t1", "label": "review",
        "agent_session": {"agent": "claude", "kind": "id", "value": "s1", "source": "hook"}}));
    assert!(restore::targets("proj", &layout, &tabs, &[with_agent, with_session]).is_empty());
}

fn snapshot(area: (u16, u16), height: u16) -> PaneLayoutSnapshot {
    serde_json::from_value(pane_layout(area, "p2", height)["layout"].clone()).unwrap()
}

#[test]
fn readiness_reads_the_client_from_the_area_and_the_size_from_the_rows() {
    let headless = restore::HEADLESS_AREA;
    assert_eq!(
        restore::readiness(&snapshot(headless, 20), "p2", Some(18)),
        Readiness::NoClient
    );
    assert_eq!(
        restore::readiness(&snapshot(CLIENT, 29), "p2", Some(27)),
        Readiness::Ready
    );
    assert_eq!(
        restore::readiness(&snapshot(CLIENT, 29), "p2", Some(29)),
        Readiness::Ready
    );
    assert_eq!(
        restore::readiness(&snapshot(CLIENT, 29), "p2", Some(26)),
        Readiness::Resizing
    );
    assert_eq!(
        restore::readiness(&snapshot(CLIENT, 20), "p2", Some(24)),
        Readiness::Resizing
    );
    assert_eq!(
        restore::readiness(&snapshot(CLIENT, 29), "p2", None),
        Readiness::Resizing
    );
    assert_eq!(
        restore::readiness(&snapshot(CLIENT, 29), "p9", Some(27)),
        Readiness::Gone
    );
    assert_eq!(
        restore::readiness(&snapshot((120, 41), 29), "p2", Some(27)),
        Readiness::Ready
    );
}

fn processes(value: Value) -> PaneProcessInfo {
    serde_json::from_value(value["process_info"].clone()).unwrap()
}

#[test]
fn only_a_shell_alone_in_the_foreground_is_idle() {
    assert!(restore::idle_shell(&processes(idle_shell(500))));
    assert!(!restore::idle_shell(&processes(running(500, "reviewr"))));
    let loading = json!({"process_info": {"pane_id": "p2", "shell_pid": 500,
        "foreground_process_group_id": 500,
        "foreground_processes": [{"pid": 500, "name": "zsh"}, {"pid": 501, "name": "mise"}]}});
    assert!(!restore::idle_shell(&processes(loading)));
    let unknown = json!({"process_info": {"pane_id": "p2",
        "foreground_processes": [{"pid": 500, "name": "zsh"}]}});
    assert!(!restore::idle_shell(&processes(unknown)));
    let empty = json!({"process_info": {"pane_id": "p2", "shell_pid": 500,
        "foreground_process_group_id": 500}});
    assert!(!restore::idle_shell(&processes(empty)));
    let shell_not_in_front = json!({"process_info": {"pane_id": "p2", "shell_pid": 500,
        "foreground_process_group_id": 600,
        "foreground_processes": [{"pid": 500, "name": "zsh"}]}});
    assert!(!restore::idle_shell(&processes(shell_not_in_front)));
}

#[test]
fn the_parent_of_a_process_is_read_from_the_system() {
    let shell = Shell::start();
    assert_eq!(restore::parent_of(shell.pid()), Some(std::process::id()));
}

#[test]
fn a_herdr_server_is_known_by_its_program_and_its_subcommand() {
    for command in [
        "/opt/homebrew/bin/herdr server",
        "herdr --session geo server",
    ] {
        assert!(restore::is_herdr_server(command), "{}", command);
    }
    for command in [
        "",
        "herdr",
        "server",
        "/opt/homebrew/bin/herdr",
        "/opt/homebrew/bin/herdr server --session geo",
        "/sbin/launchd",
        "/usr/lib/systemd/systemd --user",
        "/plugins/bin/herdr-reviewr server",
        "/usr/local/bin/notherdr server",
    ] {
        assert!(!restore::is_herdr_server(command), "{}", command);
    }
}

#[test]
fn a_parent_at_process_1_or_lower_is_refused() {
    for pid in [0, 1] {
        let refused = restore::vet_server(pid).unwrap_err();
        assert_eq!(
            refused,
            format!(
                "its parent is process {} rather than the Herdr server that started it",
                pid
            )
        );
    }
}

#[test]
fn a_parent_whose_command_is_not_herdr_server_is_refused() {
    let refused = restore::vet_server(std::process::id()).unwrap_err();
    assert!(
        refused.starts_with(&format!(
            "its parent process {} is not a Herdr server, it runs \"",
            std::process::id()
        )),
        "{}",
        refused
    );
}

#[test]
fn a_refusal_names_the_parent_program_and_none_of_its_arguments() {
    assert_eq!(
        restore::vet_command(42, "/usr/bin/python3 -m secret.module --token hunter2"),
        Err("its parent process 42 is not a Herdr server, it runs \"python3\"".to_string())
    );
    assert_eq!(
        restore::vet_command(42, ""),
        Err("its parent process 42 is not a Herdr server, it runs \"\"".to_string())
    );
}

#[test]
fn a_server_a_live_handoff_started_is_refused_as_one() {
    let refused = restore::vet_command(
        42,
        "/opt/homebrew/bin/herdr server --handoff-import /tmp/herdr.sock s3cr3t-token",
    )
    .unwrap_err();
    assert_eq!(
        refused,
        "its parent process 42 is a Herdr server that a live handoff started, and a handoff \
         keeps every pane's process, so there is nothing to restore"
    );
}

#[test]
fn herdr_in_another_form_is_refused_without_its_arguments() {
    assert_eq!(
        restore::vet_command(42, "/opt/homebrew/bin/herdr server --session s3cr3t"),
        Err(
            "its parent process 42 runs \"herdr\", but not as a Herdr server this pass knows"
                .to_string()
        )
    );
}

#[test]
fn a_herdr_server_command_is_accepted() {
    assert_eq!(
        restore::vet_command(42, "/opt/homebrew/bin/herdr server"),
        Ok(())
    );
}

#[test]
fn a_parent_whose_command_cannot_be_read_is_refused() {
    let mut ended = Command::new("true").spawn().unwrap();
    ended.wait().unwrap();
    assert_eq!(
        restore::vet_server(ended.id()).unwrap_err(),
        format!(
            "the command of its parent process {} could not be read",
            ended.id()
        )
    );
}

#[test]
fn a_herdr_server_parent_is_accepted() {
    let server = FakeServer::start(&["--version"], &TempDir::new().join("none"), &[]);
    assert_eq!(
        restore::parent_of(server.shell()).map(restore::vet_server),
        Some(Ok(()))
    );
}
