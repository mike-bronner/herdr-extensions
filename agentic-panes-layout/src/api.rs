//! The calls this plugin makes, over the kit's transport.
//!
//! **The hand-written client is gone.** Everything on the wire now comes from
//! `herdr-plugin-kit`, whose types are generated from Herdr's own published schema, so a
//! Herdr release is an ingestion step in one repository rather than a manual patch across
//! three. What is left here is the part that is this plugin's own: which methods it
//! sends, and what it does with the answers.
//!
//! # A result type is named at every call site, and that is the whole migration
//!
//! 🚨 `Client::call` is generic over the result the caller expects.
//! `generated::ResponseResult` carries all 64 shapes Herdr can answer with, and
//! deserializing it costs a binary every one of them. Naming one generated type per call
//! costs one shape and lets the linker drop the other 63.
//!
//! ✅ **Measured on this tree**, macOS 27 arm64, rustc 1.97.0, `opt-level = "s"` with
//! `strip = true`:
//!
//! | Build | Bytes |
//! |---|---|
//! | the hand-written client this replaced | 1,223,840 |
//! | kit 0.4.4, every call site naming `ResponseResult` | 3,519,344 |
//! | kit 0.4.4, a result type named at every call site | **2,448,720** |
//!
//! **So narrowing is worth 1,070,624 bytes here, 30.4% off the union rung.** ⚠️ And the
//! net against the old client is **+1,224,880, +100.1%** — the kit costs this plugin more
//! than narrowing saves it, because nine methods reach eight distinct result shapes and
//! each drags its own nested types in. What is bought for that is one description of
//! Herdr's wire format, generated from Herdr's own schema, instead of a hand-maintained
//! one that drifts every time Herdr ships. ⚠️ Those figures predate `plugin.list`, which
//! the update offer added as a tenth method with a ninth result shape, and nobody has
//! re-measured since.
//!
//! ⚠️ **There is no signal when somebody stops halfway.** The middle rung above builds,
//! runs, and passes this whole suite. It is simply a megabyte bigger, and nothing says so.
//! That is why every call below names its type, and why the list is here rather than
//! spread across the file — a new call with no type named has to be visible:
//!
//! | Method | Result type named | How the pairing was established |
//! |---|---|---|
//! | `workspace.list` | `WorkspaceListAnswer` | measured against 0.9.0 |
//! | `pane.list` | `PaneListAnswer` | measured against 0.9.0 |
//! | `tab.list` | `TabListAnswer` | measured against 0.9.0 |
//! | `layout.apply` | `LayoutApplyAnswer` | measured against 0.9.0 |
//! | `pane.rename` | `PaneInfoAnswer` | measured against 0.9.0 |
//! | `pane.send_input` | `OkAnswer` | measured against 0.9.0 |
//! | `agent.start` | `AgentStartedAnswer` | measured against 0.9.0 |
//! | `pane.get` | `PaneInfoAnswer` | measured against 0.9.4 |
//! | `pane.layout` | `PaneLayoutAnswer` | measured against 0.9.4 |
//! | `pane.process_info` | `PaneProcessInfoAnswer` | measured against 0.9.4 |
//! | `plugin.list` | `PluginListAnswer`, inside the kit's `update::lookup` | ⚠️ from the schema's name pairing, not a live server |
//! | `notification.show` | `NotificationShowAnswer`, inside the kit's `Transport` | it is what carries the delivery reason |
//! | `plugin.pane.open` | the kit's own crate-private any-success, inside `Transport` | the promise is that Herdr accepted the request |
//!
//! 🚨 **The schema says nothing about what a method answers, and the obvious guess is
//! wrong.** `workspace.move` answers `workspace_list`. Each pairing above came from a
//! live server, and a wrong one is a `CallError::Protocol` naming both tags rather than a
//! silent misread.
//!
//! # What naming the type bought beyond the bytes
//!
//! Three calls used to throw their answer away with `.map(|_| ())`: `pane.rename`,
//! `pane.send_input` and `notification.show`. The first two now refuse an answer of the
//! wrong shape, and the third hands back the delivery reason Herdr returned, which is
//! the defect the kit's §7.2 exists to fix: a dropped toast and a delivered one used to
//! be indistinguishable from information this plugin already had.

use herdr_plugin_kit::api::client::{CallError, Client};
use herdr_plugin_kit::api::generated::{
    AgentStartParams, AgentStartedAnswer, EmptyParams, LayoutApplyAnswer, LayoutApplyParams,
    LayoutNode, NotificationShowParams, NotificationShowReason, OkAnswer, PaneInfo, PaneInfoAnswer,
    PaneLayoutAnswer, PaneLayoutParams, PaneLayoutSnapshot, PaneListAnswer, PaneListParams,
    PaneProcessInfo, PaneProcessInfoAnswer, PaneProcessInfoParams, PaneRenameParams,
    PaneSendInputParams, PaneTarget, RequestMethod, TabInfo, TabListAnswer, TabListParams,
    WorkspaceInfo, WorkspaceListAnswer,
};
use herdr_plugin_kit::surface::Transport;

/// This plugin's Herdr id, and the one the manifest declares.
///
/// `plugin.pane.open` names the plugin, so a drift between this constant and the
/// manifest opens nothing and fails quietly. A test compares the two.
pub const PLUGIN_ID: &str = "mikebronner.agentic-panes-layout";

/// The title every toast this plugin sends carries.
pub const TOAST_TITLE: &str = "agent layout";

/// The Herdr error code on a refusal, for the one place that has to match one.
///
/// ⚠️ **Only `CallError::Server` carries a code.** A transport failure has none, and
/// reporting one would be inventing a refusal Herdr never made. `layout.rs` reads this to
/// tell a taken agent name from a busy pane from anything else, and those three codes
/// live beside their measurements in `name.rs`.
pub fn code(error: &CallError) -> Option<&str> {
    match error {
        CallError::Server(body) => Some(body.code.as_str()),
        _ => None,
    }
}

/// Every workspace the server holds.
pub fn workspaces(client: &Client) -> Result<Vec<WorkspaceInfo>, CallError> {
    client
        .call::<WorkspaceListAnswer>(RequestMethod::WorkspaceList(EmptyParams(
            serde_json::Map::new(),
        )))
        .map(|answer| answer.workspaces)
}

/// Every pane of one workspace, across all its tabs.
///
/// All of them rather than the active tab's, because a rebuild has to find the panes of
/// a tab it did not create.
pub fn panes(client: &Client, workspace_id: &str) -> Result<Vec<PaneInfo>, CallError> {
    client
        .call::<PaneListAnswer>(RequestMethod::PaneList(PaneListParams {
            workspace_id: Some(workspace_id.to_string()),
        }))
        .map(|answer| answer.panes)
}

/// Every tab of one workspace.
pub fn tabs(client: &Client, workspace_id: &str) -> Result<Vec<TabInfo>, CallError> {
    client
        .call::<TabListAnswer>(RequestMethod::TabList(TabListParams {
            workspace_id: Some(workspace_id.to_string()),
        }))
        .map(|answer| answer.tabs)
}

/// Which tab a `layout.apply` acts on.
///
/// Named rather than an `Option<&str>`, because the two modes destroy and create
/// respectively and a caller should have to say which.
pub enum LayoutTarget<'a> {
    ReplaceTab(&'a str),
    AddToWorkspace(&'a str),
}

/// Build a whole tab from one recursive tree, and answer with the pane ids it made.
///
/// `target` decides what happens to the workspace, and the two modes are not variations
/// of each other. Measured on 0.9.0:
///
/// - **`tab_id`** replaces that tab wholesale. The tab id changes, and every pane in it
///   is destroyed, including one running an agent.
/// - **`workspace_id`** with no `tab_id` **adds** a tab and leaves existing ones alone.
///
/// **Failure is atomic**: a rejected tree leaves no tab behind, so a caller has nothing
/// to clean up and nothing half-built to report.
///
/// Returns the pane ids in the order the leaves appear in the tree. The response echoes
/// the tree that was sent with `pane_id` filled into each leaf, so the mapping from leaf
/// to pane is exact rather than positional guesswork.
pub fn layout_apply(
    client: &Client,
    target: LayoutTarget<'_>,
    tab_label: &str,
    root: LayoutNode,
    focus: bool,
) -> Result<Vec<String>, CallError> {
    let (tab_id, workspace_id) = match target {
        LayoutTarget::ReplaceTab(tab_id) => (Some(tab_id.to_string()), None),
        LayoutTarget::AddToWorkspace(workspace_id) => (None, Some(workspace_id.to_string())),
    };

    let answered =
        client.call::<LayoutApplyAnswer>(RequestMethod::LayoutApply(LayoutApplyParams {
            focus,
            root,
            tab_id,
            tab_label: Some(tab_label.to_string()),
            workspace_id,
        }))?;

    let mut ids = Vec::new();
    collect_pane_ids(&answered.layout.root, &mut ids);
    if ids.is_empty() {
        return Err(CallError::Protocol(
            "layout.apply answered with no pane ids".to_string(),
        ));
    }
    Ok(ids)
}

/// Leaf pane ids, in the order the leaves appear. Depth first, `first` before `second`,
/// which is the order the tree was built in.
///
/// It walks the kit's `LayoutNode` rather than untyped JSON, so a node shape Herdr
/// stopped sending would fail to deserialize in `layout_apply` instead of quietly
/// walking to an empty list here.
fn collect_pane_ids(node: &LayoutNode, into: &mut Vec<String>) {
    match node {
        LayoutNode::Pane { pane_id, .. } => {
            if let Some(id) = pane_id {
                into.push(id.clone());
            }
        }
        LayoutNode::Split { first, second, .. } => {
            collect_pane_ids(first, into);
            collect_pane_ids(second, into);
        }
    }
}

/// Put a label on one pane.
pub fn pane_rename(client: &Client, pane_id: &str, label: &str) -> Result<(), CallError> {
    client
        .call::<PaneInfoAnswer>(RequestMethod::PaneRename(PaneRenameParams {
            label: Some(label.to_string()),
            pane_id: pane_id.to_string(),
        }))
        .map(|_| ())
}

/// Type a command into one pane's shell, and press return.
///
/// It goes through the shell rather than through a leaf's `command`, because that field
/// execs raw argv against the **server's** PATH — under launchd that is
/// `/usr/bin:/bin:/usr/sbin:/sbin`, so a bare `lazygit` would not resolve.
pub fn pane_run(client: &Client, pane_id: &str, command: &str) -> Result<(), CallError> {
    client
        .call::<OkAnswer>(RequestMethod::PaneSendInput(PaneSendInputParams {
            keys: vec!["enter".to_string()],
            pane_id: pane_id.to_string(),
            text: Some(command.to_string()),
        }))
        .map(|_| ())
}

pub fn pane(client: &Client, pane_id: &str) -> Result<PaneInfo, CallError> {
    client
        .call::<PaneInfoAnswer>(RequestMethod::PaneGet(PaneTarget {
            pane_id: pane_id.to_string(),
        }))
        .map(|answer| answer.pane)
}

pub fn pane_layout(client: &Client, pane_id: &str) -> Result<PaneLayoutSnapshot, CallError> {
    client
        .call::<PaneLayoutAnswer>(RequestMethod::PaneLayout(PaneLayoutParams {
            pane_id: Some(pane_id.to_string()),
        }))
        .map(|answer| answer.layout)
}

pub fn pane_process_info(client: &Client, pane_id: &str) -> Result<PaneProcessInfo, CallError> {
    client
        .call::<PaneProcessInfoAnswer>(RequestMethod::PaneProcessInfo(PaneProcessInfoParams {
            pane_id: Some(pane_id.to_string()),
        }))
        .map(|answer| answer.process_info)
}

/// Start an agent in one pane, under one name.
pub fn agent_start(
    client: &Client,
    name: &str,
    kind: &str,
    pane_id: &str,
) -> Result<(), CallError> {
    client
        .call::<AgentStartedAnswer>(RequestMethod::AgentStart(AgentStartParams {
            args: Vec::new(),
            kind: kind.to_string(),
            name: name.to_string(),
            pane_id: pane_id.to_string(),
            timeout_ms: None,
        }))
        .map(|_| ())
}

/// Send one toast, and answer **what Herdr said about delivery**.
///
/// 🚨 **The reason is returned rather than discarded, and that is the point of the
/// change.** This used to read `let _ = client.call("notification.show", …)`, so a toast
/// Herdr dropped and a toast the user read were indistinguishable here from information
/// this process already had. Four of the five reasons mean the user saw nothing.
///
/// `Err` is a toast that could not be sent at all, which is a different fact from one
/// Herdr accepted and chose not to display. Both are handed back; nothing is judged here.
///
/// The clone is the kit's `Transport` signature, not a cost: both of its methods take
/// `&mut self` so that an implementor may hold state, and the kit's own implementation
/// mutates nothing. A `Client` is a path, an id and a timeout, and the alternative is
/// threading `&mut` through every caller for a borrow nothing uses.
pub fn notify(client: &Client, body: &str) -> Result<NotificationShowReason, String> {
    client.clone().show_notification(NotificationShowParams {
        body: Some(body.to_string()),
        position: None,
        sound: None,
        title: TOAST_TITLE.to_string(),
    })
}

/// The working directory of one pane, when it reports a usable one.
///
/// ⚠️ An empty string is treated as absent. Herdr's schema makes `cwd` optional rather
/// than non-empty, and a pane that answers `""` would otherwise be picked as the
/// directory every new pane is opened in.
pub fn pane_cwd(pane: &PaneInfo) -> Option<&str> {
    pane.cwd.as_deref().filter(|cwd| !cwd.is_empty())
}

/// The agent running in one pane, when it reports a usable name.
///
/// Same reasoning as [`pane_cwd`]: an empty name is not an agent, and reading one as an
/// agent would make a rebuild ask permission to close a pane holding nothing.
pub fn pane_agent(pane: &PaneInfo) -> Option<&str> {
    pane.agent.as_deref().filter(|agent| !agent.is_empty())
}

#[cfg(test)]
mod tests {
    /// 🚨 **The only guard there is against half a migration, and it reads source text.**
    ///
    /// herdr-plugin-kit SCOPE.md §13 states the problem: naming `ResponseResult` at a call
    /// site instead of one result type builds, runs, and passes every behavioural test.
    /// ✅ Confirmed on this tree rather than taken on trust — the union rung compiles, the
    /// whole suite goes green, and the binary is 1,070,624 bytes bigger. There is no
    /// behaviour to assert about, because there is no behaviour difference.
    ///
    /// So this asserts the one thing that can be asserted: that no call in this module
    /// names the union. It is a weak test by construction and it is the strongest one
    /// available, which is exactly why it is written down with its reason rather than left
    /// to whoever next adds a call.
    ///
    /// ⚠️ A caller that genuinely wants any answer Herdr can send is entitled to name the
    /// union. Nothing here does, and the day one does this test is the conversation about
    /// whether it should.
    #[test]
    fn no_call_site_names_the_whole_response_union() {
        // ⚠️ Only the code, not this test module. `include_str!` reads the whole file, and
        // the canary below deliberately writes the pattern out — so a check over the whole
        // text would match itself and be red from the moment it was written.
        let offenders: Vec<&str> = code_above_the_tests()
            .lines()
            .filter(|line| line.contains(UNION_CALL))
            .collect();
        assert!(
            offenders.is_empty(),
            "a call naming the union costs about a megabyte and changes no behaviour, so \
             nothing else in this repository can catch it: {:?}",
            offenders
        );
    }

    /// What a call that gave up on narrowing looks like.
    ///
    /// Assembled rather than written whole, so that this constant is not itself the thing
    /// the check above looks for. The check reads the code, this reads nowhere.
    const UNION_CALL: &str = concat!("call::<", "ResponseResult", ">");

    /// Everything in this file above the test module.
    fn code_above_the_tests() -> &'static str {
        let source = include_str!("api.rs");
        source
            .split_once("\n#[cfg(test)]\n")
            .map(|(code, _)| code)
            .expect("this file has a test module, and the check has to stop at it")
    }

    /// A canary on the test above, which would pass just as happily against a filter that
    /// matched nothing. A pattern that finds no disagreement and a pattern that cannot are
    /// the same green.
    #[test]
    fn the_union_check_really_finds_a_union_call() {
        let planted = format!(
            "let a = client.call::<PaneListAnswer>(x)?;\nlet b = client.{}(y)?;\n",
            UNION_CALL
        );
        let found: Vec<&str> = planted
            .lines()
            .filter(|line| line.contains(UNION_CALL))
            .collect();
        assert_eq!(found.len(), 1, "{:?}", found);

        // And the half that matters more: the check reads the code, so it has to see a
        // call that is really there. Every narrowed call is one.
        let narrowed = code_above_the_tests()
            .lines()
            .filter(|line| line.contains("call::<"))
            .count();
        assert_eq!(
            narrowed, 10,
            "ten call sites name a result type; a check reading a file it cannot find \
             would count none and report no disagreement"
        );
    }
}
