use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use herdr_plugin_kit::api::client::{CallError, Client};
use herdr_plugin_kit::api::generated::{PaneInfo, PaneLayoutSnapshot, PaneProcessInfo, TabInfo};

use crate::api;
use crate::config::Layout;
use crate::name;

pub const HEADLESS_AREA: (u16, u16) = (120, 40);

pub const CHROME_ROWS: u64 = 2;

pub const IDLE_POLLS: u32 = 2;

pub struct Pacing {
    pub poll: Duration,
    pub max_polls: u32,
    pub busy_polls: u32,
}

pub const PACING: Pacing = Pacing {
    poll: Duration::from_millis(name::BUSY_WAIT_MS),
    max_polls: 1200,
    busy_polls: name::BUSY_MAX_TRIES,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub workspace: String,
    pub pane_id: String,
    pub label: String,
    pub command: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Readiness {
    NoClient,
    Resizing,
    Gone,
    Ready,
}

pub fn targets(
    workspace: &str,
    layout: &Layout,
    tabs: &[TabInfo],
    panes: &[PaneInfo],
) -> Vec<Target> {
    let mut found = Vec::new();
    for tab in &layout.tabs {
        let mut commands: HashMap<&str, Vec<&str>> = HashMap::new();
        for pane in &tab.panes {
            if let (Some(label), Some(command)) = (pane.label.as_deref(), pane.command.as_deref()) {
                commands.entry(label).or_default().push(command);
            }
        }
        let tab_ids: Vec<&str> = tabs
            .iter()
            .filter(|t| t.label == tab.name)
            .map(|t| t.tab_id.as_str())
            .collect();
        for pane in panes
            .iter()
            .filter(|p| tab_ids.contains(&p.tab_id.as_str()))
        {
            if runs_an_agent(pane) {
                continue;
            }
            let Some(label) = pane.label.as_deref() else {
                continue;
            };
            if let Some([command]) = commands.get(label).map(Vec::as_slice) {
                found.push(Target {
                    workspace: workspace.to_string(),
                    pane_id: pane.pane_id.clone(),
                    label: label.to_string(),
                    command: command.to_string(),
                });
            }
        }
    }
    found
}

pub fn runs_an_agent(pane: &PaneInfo) -> bool {
    api::pane_agent(pane).is_some() || pane.agent_session.is_some()
}

pub fn readiness(
    layout: &PaneLayoutSnapshot,
    pane_id: &str,
    viewport_rows: Option<u64>,
) -> Readiness {
    if (layout.area.width, layout.area.height) == HEADLESS_AREA {
        return Readiness::NoClient;
    }
    let Some(pane) = layout.panes.iter().find(|p| p.pane_id == pane_id) else {
        return Readiness::Gone;
    };
    let height = u64::from(pane.rect.height);
    match viewport_rows {
        Some(rows) if rows <= height && height - rows <= CHROME_ROWS => Readiness::Ready,
        _ => Readiness::Resizing,
    }
}

pub fn idle_shell(info: &PaneProcessInfo) -> bool {
    match (info.shell_pid, info.foreground_process_group_id) {
        (Some(shell), Some(group)) if shell == group => {
            matches!(info.foreground_processes.as_slice(), [only] if only.pid == shell)
        }
        _ => false,
    }
}

#[cfg(unix)]
pub fn server_pid() -> Option<u32> {
    Some(std::os::unix::process::parent_id())
}

#[cfg(not(unix))]
pub fn server_pid() -> Option<u32> {
    None
}

fn ps(field: &str, pid: u32) -> Option<String> {
    let out = Command::new("ps")
        .args(["-ww", "-o", field, "-p", &pid.to_string()])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8(out.stdout).ok()?.trim().to_string())
}

pub fn parent_of(pid: u32) -> Option<u32> {
    ps("ppid=", pid)?.parse().ok()
}

pub fn is_herdr_server(command: &str) -> bool {
    let words: Vec<&str> = command.split_whitespace().collect();
    matches!(
        words.as_slice(),
        [program, .., "server"] if Path::new(program).file_name().is_some_and(|name| name == "herdr")
    )
}

pub fn vet_server(pid: u32) -> Result<(), String> {
    if pid <= 1 {
        return Err(format!(
            "its parent is process {} rather than the Herdr server that started it",
            pid
        ));
    }
    match ps("args=", pid) {
        Some(command) => vet_command(pid, &command),
        None => Err(format!(
            "the command of its parent process {} could not be read",
            pid
        )),
    }
}

pub fn vet_command(pid: u32, command: &str) -> Result<(), String> {
    if is_herdr_server(command) {
        return Ok(());
    }
    let words: Vec<&str> = command.split_whitespace().collect();
    let program = words
        .first()
        .and_then(|word| Path::new(word).file_name())
        .map_or(String::new(), |name| name.to_string_lossy().into_owned());
    if program != "herdr" {
        return Err(format!(
            "its parent process {} is not a Herdr server, it runs \"{}\"",
            pid, program
        ));
    }
    if words.contains(&"--handoff-import") {
        return Err(format!(
            "its parent process {} is a Herdr server that a live handoff started, \
             and a handoff keeps every pane's process, so there is nothing to restore",
            pid
        ));
    }
    Err(format!(
        "its parent process {} runs \"herdr\", but not as a Herdr server this pass knows",
        pid
    ))
}

fn foreground(info: &PaneProcessInfo) -> String {
    let names: Vec<&str> = info
        .foreground_processes
        .iter()
        .filter(|p| Some(p.pid) != info.shell_pid)
        .map(|p| p.name.as_str())
        .collect();
    if names.is_empty() {
        "something other than its shell".to_string()
    } else {
        names.join(", ")
    }
}

pub struct Sent {
    path: PathBuf,
    shells: BTreeMap<String, u32>,
}

impl Sent {
    pub fn load(path: PathBuf) -> Result<Sent, String> {
        let shells = match std::fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str(&text).map_err(|e| {
                format!(
                    "{} is not a send record, so a shell could be sent its command twice: {}",
                    path.display(),
                    e
                )
            })?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
            Err(e) => return Err(format!("cannot read {}: {}", path.display(), e)),
        };
        Ok(Sent { path, shells })
    }

    pub fn received(&self, pane_id: &str, shell_pid: u32) -> bool {
        self.shells.get(pane_id) == Some(&shell_pid)
    }

    pub fn forget_all_but(&mut self, listed: &HashSet<String>) -> std::io::Result<()> {
        let before = self.shells.len();
        self.shells.retain(|pane_id, _| listed.contains(pane_id));
        if self.shells.len() == before {
            return Ok(());
        }
        self.save()
    }

    fn record(&mut self, pane_id: &str, shell_pid: u32) -> std::io::Result<()> {
        self.shells.insert(pane_id.to_string(), shell_pid);
        self.save()
    }

    fn save(&self) -> std::io::Result<()> {
        let staged = self.path.with_extension("tmp");
        std::fs::write(&staged, serde_json::to_string(&self.shells)?)?;
        std::fs::rename(staged, &self.path)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    pub text: String,
    pub toast: bool,
}

fn skipped(text: String) -> Step {
    Step::Done(Note { text, toast: false })
}

fn reported(text: String) -> Step {
    Step::Done(Note { text, toast: true })
}

struct Pending {
    target: Target,
    last: Readiness,
    idle: u32,
    busy: u32,
    vetted: Option<u32>,
}

enum Step {
    Wait,
    Done(Note),
    Stop(Note),
}

type Parent<'a> = &'a dyn Fn() -> Option<u32>;

fn moved(server: u32, parent: Parent) -> Option<Note> {
    let now = parent();
    if now == Some(server) {
        return None;
    }
    let now = now.map_or("cannot be read".to_string(), |pid| {
        format!("is now {}", pid)
    });
    Some(Note {
        text: format!(
            "its parent was the Herdr server {} and {}, so the pass stops and sends nothing more",
            server, now
        ),
        toast: false,
    })
}

fn describe(target: &Target) -> String {
    format!(
        "{}: pane {} (\"{}\")",
        target.workspace, target.pane_id, target.label
    )
}

fn unreadable(target: &Target, what: &str, error: CallError) -> Step {
    if api::code(&error) == Some("pane_not_found") {
        return skipped(format!("{} is gone", describe(target)));
    }
    reported(format!(
        "{} left alone, {} could not be read: {}",
        describe(target),
        what,
        error
    ))
}

fn step(
    client: &Client,
    pending: &mut Pending,
    pacing: &Pacing,
    sent: &mut Sent,
    server: u32,
    parent: Parent,
) -> Step {
    let target = &pending.target;
    let pane = match api::pane(client, &target.pane_id) {
        Ok(pane) => pane,
        Err(e) => return unreadable(target, "it", e),
    };
    if pane.label.as_deref() != Some(target.label.as_str()) {
        return skipped(format!(
            "{} left alone, it no longer carries that label",
            describe(target)
        ));
    }
    if runs_an_agent(&pane) {
        return skipped(format!(
            "{} left alone, an agent runs in it",
            describe(target)
        ));
    }
    let info = match api::pane_process_info(client, &target.pane_id) {
        Ok(info) => info,
        Err(e) => return unreadable(target, "its processes", e),
    };
    if let Some(shell) = info.shell_pid {
        if sent.received(&target.pane_id, shell) {
            return skipped(format!(
                "{} left alone, its shell {} already received \"{}\"",
                describe(target),
                shell,
                target.command
            ));
        }
        if pending.vetted != Some(shell) {
            match parent_of(shell) {
                Some(parent) if parent == server => pending.vetted = Some(shell),
                Some(_) => {
                    return skipped(format!(
                        "{} left alone, its shell {} was not started by this Herdr server",
                        describe(target),
                        shell
                    ))
                }
                None => {
                    return match api::pane(client, &target.pane_id) {
                        Err(e) if api::code(&e) == Some("pane_not_found") => {
                            skipped(format!("{} is gone", describe(target)))
                        }
                        _ => reported(format!(
                            "{} left alone, the parent of its shell {} could not be read",
                            describe(target),
                            shell
                        )),
                    }
                }
            }
        }
    }
    let layout = match api::pane_layout(client, &target.pane_id) {
        Ok(layout) => layout,
        Err(e) => return unreadable(target, "its layout", e),
    };
    pending.last = readiness(
        &layout,
        &target.pane_id,
        pane.scroll.map(|s| s.viewport_rows),
    );
    match pending.last {
        Readiness::Gone => return skipped(format!("{} is gone", describe(target))),
        Readiness::NoClient | Readiness::Resizing => {
            pending.idle = 0;
            return Step::Wait;
        }
        Readiness::Ready => {}
    }
    let shell = match info.shell_pid {
        Some(shell) if idle_shell(&info) => shell,
        _ => {
            pending.idle = 0;
            pending.busy += 1;
            if pending.busy >= pacing.busy_polls {
                return skipped(format!(
                    "{} left alone, it is running {} rather than an idle shell",
                    describe(target),
                    foreground(&info)
                ));
            }
            return Step::Wait;
        }
    };
    pending.idle += 1;
    if pending.idle < IDLE_POLLS {
        return Step::Wait;
    }
    if let Some(note) = moved(server, parent) {
        return Step::Stop(note);
    }
    if let Err(e) = sent.record(&target.pane_id, shell) {
        return reported(format!(
            "{}: \"{}\" was not sent, the send record could not be written: {}",
            describe(target),
            target.command,
            e
        ));
    }
    match api::pane_run(client, &target.pane_id, &target.command) {
        Ok(()) => reported(format!(
            "{}: started \"{}\"",
            describe(target),
            target.command
        )),
        Err(e) => reported(format!(
            "{}: \"{}\" would not run: {}",
            describe(target),
            target.command,
            e
        )),
    }
}

fn gave_up(pending: &Pending, pacing: &Pacing) -> Note {
    let why = match pending.last {
        Readiness::NoClient => "no UI client attached",
        Readiness::Resizing => "the pane not yet at the size its layout gives it",
        Readiness::Ready => "its shell still not idle",
        Readiness::Gone => "the pane gone",
    };
    Note {
        text: format!(
            "{} not restored: gave up after {}s with {}, so \"{}\" was not sent",
            describe(&pending.target),
            (pacing.poll * pacing.max_polls).as_secs(),
            why,
            pending.target.command
        ),
        toast: true,
    }
}

fn stopped(mut notes: Vec<Note>, why: Note, pending: &[Pending]) -> Vec<Note> {
    notes.push(why);
    if !pending.is_empty() {
        let lines: Vec<String> = pending
            .iter()
            .map(|p| {
                format!(
                    "{} not restored: the pass stopped when its parent stopped being the \
                     Herdr server it started under, so \"{}\" will not be sent",
                    describe(&p.target),
                    p.target.command
                )
            })
            .collect();
        notes.push(Note {
            text: lines.join("\n"),
            toast: true,
        });
    }
    notes
}

pub fn run(
    client: &Client,
    targets: Vec<Target>,
    pacing: &Pacing,
    sent: &mut Sent,
    server: u32,
    parent: Parent,
) -> Vec<Note> {
    let mut notes = Vec::new();
    let mut pending: Vec<Pending> = targets
        .into_iter()
        .map(|target| Pending {
            target,
            last: Readiness::NoClient,
            idle: 0,
            busy: 0,
            vetted: None,
        })
        .collect();
    for _ in 0..pacing.max_polls {
        if let Some(note) = moved(server, parent) {
            return stopped(notes, note, &pending);
        }
        let mut i = 0;
        while i < pending.len() {
            match step(client, &mut pending[i], pacing, sent, server, parent) {
                Step::Wait => i += 1,
                Step::Done(note) => {
                    notes.push(note);
                    pending.remove(i);
                }
                Step::Stop(note) => return stopped(notes, note, &pending),
            }
        }
        if pending.is_empty() {
            return notes;
        }
        std::thread::sleep(pacing.poll);
    }
    notes.extend(pending.iter().map(|p| gave_up(p, pacing)));
    notes
}
