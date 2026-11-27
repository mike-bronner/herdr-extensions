use std::collections::HashSet;
use std::fs::{File, TryLockError};
use std::path::Path;
use std::time::SystemTime;

use herdr_plugin_kit::api::client::{Client, Socket};
use herdr_plugin_kit::api::generated::{NotificationShowReason, WorkspaceInfo};
use herdr_plugin_kit::env::{
    Environment, BIN_PATH_VAR, PLUGIN_EVENT_JSON_VAR, PLUGIN_STATE_DIR_VAR,
};
use herdr_plugin_kit::update as kit;

use agent_layout::api::{self, PLUGIN_ID};
use agent_layout::{check, config, issues, layout, popup, project, restore, update};

fn main() {
    let env = Environment::from_process();
    let code = match run(&env) {
        Ok(()) => 0,
        Err(Exit(message)) => {
            report(client_for_reporting(&env).as_ref(), &message);
            1
        }
    };
    std::process::exit(code);
}

struct Exit(String);

/// A client good enough to send one toast about a failure, or nothing.
///
/// It resolves the socket the same way a real run does, and answers `None` only where no
/// socket can be named at all — which today means off Unix. A failure still reaches
/// stderr either way, so a missing toast costs the diagnostic nothing.
fn client_for_reporting(env: &Environment) -> Option<Client> {
    Socket::resolve(env)
        .ok()
        .map(|socket| Client::new(socket, PLUGIN_ID))
}

struct Args {
    workspace: Option<String>,
    agent_name: Option<String>,
    from_event: bool,
    confirm: bool,
    rebuild: bool,
    check: bool,
    check_update: bool,
    issues: bool,
    restore: bool,
    version: bool,
}

fn parse_args() -> Result<Args, String> {
    let mut args = Args {
        workspace: None,
        agent_name: None,
        from_event: false,
        confirm: false,
        rebuild: false,
        check: false,
        check_update: false,
        issues: false,
        restore: false,
        version: false,
    };
    let mut raw = std::env::args().skip(1);
    while let Some(flag) = raw.next() {
        match flag.as_str() {
            "--from-event" => {
                if args.from_event {
                    return Err("--from-event given more than once".to_string());
                }
                args.from_event = true;
            }
            "--confirm" => {
                if args.confirm {
                    return Err("--confirm given more than once".to_string());
                }
                args.confirm = true;
            }
            "--rebuild" => {
                if args.rebuild {
                    return Err("--rebuild given more than once".to_string());
                }
                args.rebuild = true;
            }
            "--check" => {
                if args.check {
                    return Err("--check given more than once".to_string());
                }
                args.check = true;
            }
            kit::CHECK_FLAG => {
                if args.check_update {
                    return Err(format!("{} given more than once", kit::CHECK_FLAG));
                }
                args.check_update = true;
            }
            "--issues" => {
                if args.issues {
                    return Err("--issues given more than once".to_string());
                }
                args.issues = true;
            }
            "--restore" => {
                if args.restore {
                    return Err("--restore given more than once".to_string());
                }
                args.restore = true;
            }
            "--version" | "-V" => {
                if args.version {
                    return Err("--version given more than once".to_string());
                }
                args.version = true;
            }
            "--workspace" => {
                if args.workspace.is_some() {
                    return Err("--workspace given more than once".to_string());
                }
                args.workspace = Some(value(raw.next(), "--workspace needs a workspace id")?);
            }
            "--agent-name" => {
                if args.agent_name.is_some() {
                    return Err("--agent-name given more than once".to_string());
                }
                args.agent_name = Some(value(raw.next(), "--agent-name needs an agent name")?);
            }
            other => return Err(format!("unknown argument: {}", other)),
        }
    }
    // Two targets, and neither would be the obvious winner.
    if args.from_event && args.workspace.is_some() {
        return Err("--from-event and --workspace both name a workspace".to_string());
    }
    if args.restore && (args.from_event || args.workspace.is_some() || args.agent_name.is_some()) {
        return Err(
            "--restore covers every workspace and starts no agent, so it takes no other target"
                .to_string(),
        );
    }
    Ok(args)
}

fn value(given: Option<String>, complaint: &str) -> Result<String, String> {
    match given {
        Some(v) if !v.is_empty() => Ok(v),
        _ => Err(complaint.to_string()),
    }
}

/// The id of the workspace the triggering event is about, or `None` when the payload
/// names none.
///
/// The event path targets this id rather than the focused workspace, because Herdr emits
/// `worktree.created` before it focuses the new workspace: a real prefix+ctrl+n on 0.9.1
/// carried `"focused": false`. Every shape without a usable id answers `None`, and the
/// caller turns that into a silent exit, since "this event was not mine" is not a failure.
///
/// The payload is read out of the `Environment` rather than the process, so one reader
/// resolves every launch variable this binary consults. The variable's name comes from
/// the kit, because it is Herdr's launch contract rather than this plugin's convention.
fn event_workspace_id(env: &Environment) -> Option<String> {
    let raw = env.get(PLUGIN_EVENT_JSON_VAR)?;
    let parsed: serde_json::Value = serde_json::from_str(raw).ok()?;
    parsed
        .get("data")?
        .get("workspace")?
        .get("workspace_id")?
        .as_str()
        .filter(|id| !id.is_empty())
        .map(str::to_string)
}

fn run(env: &Environment) -> Result<(), Exit> {
    let args = parse_args().map_err(Exit)?;

    // First of all, because the question it answers is "what is this?" and that must be
    // answerable when everything else is broken. It reads nothing and reaches nothing.
    //
    // 🔑 The report is the kit's, and the macro is what makes that safe: `env!` resolves
    // in whichever crate it is written in, so a plain kit function would have captured
    // the kit's own version and reported it as this plugin's. `version_report!` expands
    // here, in this crate, and reads what this crate's own build.rs stamped.
    if args.version {
        print!(
            "{}",
            herdr_plugin_kit::version_report!(env!("CARGO_BIN_NAME"), env)
        );
        return Ok(());
    }

    // The popup pane runs this same binary. It talks to a terminal and a file, not
    // to the socket, so it returns before anything else is resolved.
    if args.confirm {
        return popup::run(env).map_err(Exit);
    }

    // The issues popup is this same binary too, and like the confirmation it talks to a
    // terminal and a file rather than to the socket.
    if args.issues {
        return issues::run_popup(env).map_err(Exit);
    }

    // The detached update check, spawned by an earlier run. Nobody is watching it, so it
    // never reports a failure as a toast: what it learned is the result file.
    if args.check_update {
        // The kit prints nothing, so the one line for `herdr plugin log list` is written
        // here. `None` is an install the kit refused, and then nothing was asked.
        if let Ok(socket) = Socket::resolve(env) {
            if let Some(decision) = kit::run_check(
                &Client::new(socket, PLUGIN_ID),
                PLUGIN_ID,
                update::STATE_DIR,
                SystemTime::now(),
                update::INTERVAL,
                &kit::CurlReleases::default(),
            ) {
                eprintln!("agent-layout: update check: {:?}", decision);
            }
        }
        return Ok(());
    }

    // Before the socket, deliberately. A real run resolves the workspace first, so it
    // cannot reach config parsing without a server; the whole point of --check is that
    // it can, and that it touches nothing while doing it.
    if args.check {
        std::process::exit(check::run(env, &check::current_dir()));
    }

    if args.restore {
        return restore(env);
    }

    // The event path names its target from the payload, the same way `--workspace` does.
    let wanted = if args.from_event {
        match event_workspace_id(env) {
            Some(id) => Some(id),
            None => return Ok(()),
        }
    } else {
        args.workspace.clone()
    };

    // Only the automatic path wants the guard. `--rebuild` is the explicit way to ask
    // for the other behaviour and is what the manifest's `[[actions]]` entry passes,
    // so the manifest reads as what it does. It is also the default for a bare
    // invocation, which is what keeps the README's documented `[[keys.command]]`
    // shell binding working without an edit.
    let on_existing = if args.from_event && !args.rebuild {
        layout::OnExisting::Skip
    } else {
        layout::OnExisting::Rebuild
    };

    let socket = Socket::resolve(env).map_err(|e| Exit(format!("cannot reach Herdr: {}", e)))?;
    let client = Client::new(socket, PLUGIN_ID);

    let workspaces =
        api::workspaces(&client).map_err(|e| Exit(format!("cannot list the workspaces: {}", e)))?;

    let target = match wanted.as_deref() {
        Some(wanted) => workspaces
            .iter()
            .find(|w| w.workspace_id == wanted)
            .cloned()
            .ok_or_else(|| Exit(format!("no workspace \"{}\" in the Herdr server", wanted)))?,
        None => workspaces
            .iter()
            .find(|w| w.focused)
            .cloned()
            .ok_or_else(|| {
                Exit("cannot read a focused workspace from the Herdr server".to_string())
            })?,
    };

    let all_panes = api::panes(&client, &target.workspace_id)
        .map_err(|e| Exit(format!("{}: cannot list the panes: {}", target.label, e)))?;
    let tabs = api::tabs(&client, &target.workspace_id)
        .map_err(|e| Exit(format!("{}: cannot list the tabs: {}", target.label, e)))?;

    let cwd = all_panes
        .iter()
        .filter(|p| p.tab_id == target.active_tab_id)
        .find_map(api::pane_cwd)
        .ok_or_else(|| {
            Exit(format!(
                "{}: no pane reports a working directory",
                target.label
            ))
        })?
        .to_string();

    let loaded = config::load(env);
    let candidates = project::candidates(checkout_path(&target), repo_root(&target), &cwd);
    let chosen = loaded.choose(env, &candidates);

    // Every diagnostic reaches stderr, which is what `herdr plugin log list` keeps and
    // the only record that survives when nothing renders.
    let mut problems: Vec<String> = loaded.diagnostics.clone();
    if let Some(note) = &chosen.diagnostic {
        problems.push(format!("{}: {}", target.label, note));
    }
    for note in &problems {
        eprintln!("agent-layout: {}", note);
    }

    let plan = layout::Target {
        workspace_id: target.workspace_id.clone(),
        label: target.label.clone(),
        active_tab_id: target.active_tab_id.clone(),
        panes: all_panes,
        tabs,
    };

    let outcome = layout::apply(
        &client,
        &plan,
        &chosen.layout,
        args.agent_name.as_deref(),
        &cwd,
        on_existing,
    )
    .map_err(|layout::Fatal(message)| Exit(message))?;

    for note in &outcome.notes {
        report(Some(&client), &format!("{}: {}", target.label, note));
    }

    // This install's record, read once. `None` for a local install and for any failure
    // to read it, and then nothing below touches an update: no file, no check, no offer.
    let managed = kit::lookup(&client, PLUGIN_ID, update::STATE_DIR);
    let now = SystemTime::now();

    // The automatic run offers an update as one more line in its summary toast, and
    // never as a popup. The line is recorded only once Herdr says the toast was shown.
    let toast_offer = match (&managed, args.from_event) {
        (Some((plugin, files)), true) => update::toast_line(plugin, files, now),
        _ => None,
    };
    let mut said = summary(&target.label, &loaded, &chosen, &outcome);
    if let Some(line) = &toast_offer {
        said.push('\n');
        said.push_str(line);
    }
    eprintln!("agent-layout: {}", said);
    let delivered = api::notify(&client, &said);
    if let (Some(_), Some((_, files))) = (&toast_offer, &managed) {
        if matches!(delivered, Ok(NotificationShowReason::Shown)) {
            update::toast_shown(files, now);
        }
    }

    // AFTER the layout, deliberately, and without waiting for it. A config problem is a
    // cosmetic warning, and gating pane creation on a dialog would turn it into a stall.
    // By here every pane exists and the agent has started.
    //
    // One toast about the problems, never one per problem: measured on 0.9.0, a second
    // toast answers Busy and there is a rate limit on top of that, so the old
    // per-diagnostic loop could never have shown more than its first item.
    let reported = issues::show(
        &client,
        &target.label,
        &match &loaded.source {
            Some(path) => path.display().to_string(),
            None => config::config_path(env).display().to_string(),
        },
        &problems,
    );

    if let Some((plugin, files)) = &managed {
        // Before the dialog, which can wait on the user for minutes.
        kit::spawn_check_if_due(files, now, update::INTERVAL);

        // A layout the user started offers the update in a dialog. Only one popup can
        // be open at a time, so an issues popup opened by this run takes precedence and
        // the offer waits for a later run.
        let issues_open = reported.as_ref().is_some_and(|shown| shown.opened);
        if !args.from_event && !issues_open {
            if let Some(note) =
                update::offer_in_dialog(&client, plugin, files, now, env.get(BIN_PATH_VAR))
            {
                report(Some(&client), &note);
            }
        }
    }
    Ok(())
}

fn restore(env: &Environment) -> Result<(), Exit> {
    let state = env
        .get(PLUGIN_STATE_DIR_VAR)
        .filter(|dir| !dir.is_empty())
        .ok_or_else(|| {
            Exit(format!(
                "restore: {} is not set, so it has nowhere to keep its lock and send record",
                PLUGIN_STATE_DIR_VAR
            ))
        })?;
    let server = restore::server_pid().ok_or_else(|| {
        Exit(
            "restore: cannot tell which process is the Herdr server here, so it types into no shell"
                .to_string(),
        )
    })?;
    if let Err(why) = restore::vet_server(server) {
        eprintln!("agent-layout: restore: {}, so it types into no shell", why);
        return Ok(());
    }
    let lock = std::fs::create_dir_all(state)
        .and_then(|()| File::create(Path::new(state).join("restore.lock")))
        .map_err(|e| Exit(format!("restore: cannot open the lock in {}: {}", state, e)))?;
    match lock.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => {
            eprintln!("agent-layout: restore: another pass is already waiting, so this one stops");
            return Ok(());
        }
        Err(TryLockError::Error(e)) => {
            return Err(Exit(format!(
                "restore: cannot take the lock in {}: {}",
                state, e
            )))
        }
    }
    let mut sent = restore::Sent::load(Path::new(state).join("restore-sent.json"))
        .map_err(|e| Exit(format!("restore: {}", e)))?;

    let socket = Socket::resolve(env).map_err(|e| Exit(format!("cannot reach Herdr: {}", e)))?;
    let client = Client::new(socket, PLUGIN_ID);
    let workspaces =
        api::workspaces(&client).map_err(|e| Exit(format!("cannot list the workspaces: {}", e)))?;
    let loaded = config::load(env);
    for note in &loaded.diagnostics {
        eprintln!("agent-layout: restore: {}", note);
    }

    let mut targets = Vec::new();
    let mut listed = Some(HashSet::new());
    for workspace in &workspaces {
        let (panes, tabs) = match (
            api::panes(&client, &workspace.workspace_id),
            api::tabs(&client, &workspace.workspace_id),
        ) {
            (Ok(panes), Ok(tabs)) => (panes, tabs),
            (Err(e), _) | (_, Err(e)) => {
                eprintln!(
                    "agent-layout: restore: {}: left alone, cannot list it: {}",
                    workspace.label, e
                );
                listed = None;
                continue;
            }
        };
        if let Some(listed) = listed.as_mut() {
            listed.extend(panes.iter().map(|p| p.pane_id.clone()));
        }
        let Some(cwd) = panes
            .iter()
            .filter(|p| p.tab_id == workspace.active_tab_id)
            .find_map(api::pane_cwd)
        else {
            continue;
        };
        let candidates = project::candidates(checkout_path(workspace), repo_root(workspace), cwd);
        let chosen = loaded.choose(env, &candidates);
        targets.extend(restore::targets(
            &workspace.label,
            &chosen.layout,
            &tabs,
            &panes,
        ));
    }

    if let Some(listed) = listed {
        if let Err(e) = sent.forget_all_but(&listed) {
            eprintln!(
                "agent-layout: restore: the send record keeps panes that are gone, it could not be written: {}",
                e
            );
        }
    }
    if targets.is_empty() {
        eprintln!("agent-layout: restore: no pane is waiting for its command");
        return Ok(());
    }
    let notes = restore::run(
        &client,
        targets,
        &restore::PACING,
        &mut sent,
        server,
        &restore::server_pid,
    );
    for note in &notes {
        eprintln!("agent-layout: restore: {}", note.text);
    }
    let toast: Vec<&str> = notes
        .iter()
        .filter(|n| n.toast)
        .map(|n| n.text.as_str())
        .collect();
    if !toast.is_empty() {
        let _ = api::notify(&client, &toast.join("\n"));
    }
    Ok(())
}

/// The workspace's checkout path, when it has a worktree.
///
/// The generated `WorkspaceInfo` nests these under `worktree`, where the hand-written
/// client flattened them. Reading them here keeps the nesting in one place rather than
/// spreading `Option` chains through the caller.
fn checkout_path(workspace: &WorkspaceInfo) -> Option<&str> {
    workspace
        .worktree
        .as_ref()
        .map(|tree| tree.checkout_path.as_str())
        .filter(|path| !path.is_empty())
}

/// The workspace's repository root, when it has a worktree.
fn repo_root(workspace: &WorkspaceInfo) -> Option<&str> {
    workspace
        .worktree
        .as_ref()
        .map(|tree| tree.repo_root.as_str())
        .filter(|path| !path.is_empty())
}

fn summary(
    workspace_label: &str,
    loaded: &config::Loaded,
    chosen: &config::Chosen,
    outcome: &layout::Outcome,
) -> String {
    let origin = match (&loaded.source, &chosen.rule_path) {
        (Some(path), Some(rule)) => format!("{} for {}", path.display(), rule),
        (Some(path), None) => format!("{}, the default", path.display()),
        (None, _) => "built in, no config file".to_string(),
    };

    let mut parts = Vec::new();
    if !outcome.built.is_empty() {
        parts.push(format!("laid out {}", outcome.built.join(", ")));
    }
    if !outcome.rebuilt.is_empty() {
        parts.push(format!("rebuilt {}", outcome.rebuilt.join(", ")));
    }
    if !outcome.skipped.is_empty() {
        parts.push(format!(
            "left {} alone, already there",
            outcome.skipped.join(", ")
        ));
    }
    if !outcome.declined.is_empty() {
        parts.push(format!(
            "left {} untouched, not confirmed",
            outcome.declined.join(", ")
        ));
    }
    if parts.is_empty() {
        parts.push("nothing to do".to_string());
    }
    format!(
        "{}: layout \"{}\" ({}) — {}",
        workspace_label,
        chosen.name,
        origin,
        parts.join("; ")
    )
}

/// Says it on stderr, and tries to say it as a toast.
///
/// ⚠️ **The toast's delivery reason is deliberately not acted on here.** Four of the five
/// reasons mean the user saw nothing, and the honest answer to that is the pane
/// `issues::show` opens rather than a second toast about the first. stderr is the record
/// that survives either way, and it is what `herdr plugin log list` keeps.
fn report(client: Option<&Client>, message: &str) {
    eprintln!("agent-layout: {}", message);
    if let Some(client) = client {
        let _ = api::notify(client, message);
    }
}
