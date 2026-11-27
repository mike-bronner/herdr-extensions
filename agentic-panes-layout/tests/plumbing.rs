//! The manifest, the sh shim, the event hook, and drift between code and docs.
//!
//! Herdr re-reads herdr-plugin.toml from disk when it dispatches an event rather
//! than trusting the copy it cached in plugins.json, measured on 0.8.2. An edit
//! takes effect on the very next event. The other half of that is what these tests
//! are for: a syntax error in the manifest stops every dispatch for this plugin,
//! with no toast, no error and nothing surfaced. The plugin simply goes quiet, and
//! the first sign is a worktree that never gets laid out.
//!
//! Unlike the previous Python suite, parsing the manifest needs no special
//! interpreter here: the crate already depends on a TOML parser, so the check that
//! used to be skipped on macOS Python 3.9 now always runs. The loud skip banner
//! that suite printed is gone because the reason for it is gone.

use std::path::{Path, PathBuf};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read(relative: &str) -> String {
    let path = root().join(relative);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {}", path.display(), e))
}

fn manifest() -> toml::Table {
    read("herdr-plugin.toml")
        .parse::<toml::Table>()
        .expect("herdr-plugin.toml is not valid TOML")
}

#[test]
fn the_manifest_parses() {
    manifest();
}

#[test]
fn a_typo_in_the_manifest_is_really_caught() {
    // A canary on the test above, which would pass for two very different reasons:
    // the manifest is valid, or nothing is really parsing it. The fixture is the
    // REAL manifest plus one unterminated string, which is what a typo looks like.
    let typo = format!("{}\nname = \"unterminated\n", read("herdr-plugin.toml"));
    assert!(typo.parse::<toml::Table>().is_err());
}

#[test]
fn the_manifest_subscribes_exactly_the_events_that_were_argued_for() {
    // Both halves matter. Losing worktree.created stops the layout entirely.
    // Gaining an unplanned subscription is worse than useless: the events fire
    // about a millisecond apart, Herdr does not serialize hooks, and two
    // concurrent acting copies would both see one free tab and both build it.
    // Gate 1 in bin/on-event absorbs that, which is what makes worktree.opened
    // safe to subscribe as log-only instrumentation.
    //
    // Pinned to the exact list on purpose, never a membership check: the whole
    // value of this test is catching a subscription nobody argued for.
    let events: Vec<String> = manifest()["events"]
        .as_array()
        .expect("[[events]] must be an array")
        .iter()
        .map(|e| e["on"].as_str().expect("each event needs `on`").to_string())
        .collect();
    assert_eq!(events, vec!["worktree.created", "worktree.opened"]);
}

#[test]
fn every_event_dispatches_the_hook_and_nothing_else() {
    for event in manifest()["events"].as_array().unwrap() {
        let command: Vec<String> = event["command"]
            .as_array()
            .expect("each event needs `command`")
            .iter()
            .map(|c| c.as_str().unwrap().to_string())
            .collect();
        assert_eq!(command, vec!["sh", "bin/on-event"]);
    }
}

#[test]
fn the_herdr_floor_matches_the_sibling_plugin() {
    // 0.9.0 matches `mikebronner.project-finder`, which declares the same. It is a
    // consistency decision across Mike's two plugins rather than a technical
    // requirement: every method this plugin sends exists at protocol 20, which is
    // 0.8.2, and that was measured rather than assumed.
    assert_eq!(
        manifest()["min_herdr_version"].as_str(),
        Some("0.9.0"),
        "the floor moved; it tracks the sibling plugin, not the protocol"
    );
}

#[test]
fn the_manifest_declares_the_action_the_keybinding_names() {
    // A plugin manifest cannot declare keybindings: RawPluginManifest has no `keys`
    // field at either version, so a [[keys.command]] block inside one is silently
    // ignored. What it can declare is an action, which the user's own binding then
    // names as `type = "plugin_action"`.
    //
    // The action's command is the launcher, not target/release, so a linked checkout
    // still rebuilds when its sources change and a profile change cannot break it.
    let parsed = manifest();
    let actions = parsed["actions"]
        .as_array()
        .expect("[[actions]] must be an array");
    assert_eq!(actions.len(), 1);
    let action = &actions[0];
    assert_eq!(action["id"].as_str(), Some("apply"));
    let command: Vec<String> = action["command"]
        .as_array()
        .expect("an action needs a command")
        .iter()
        .map(|c| c.as_str().unwrap().to_string())
        .collect();
    assert_eq!(command, vec!["sh", "bin/launcher", "--rebuild"]);
}

#[test]
fn the_readme_documents_the_plugin_action_binding_that_the_manifest_provides() {
    // The binding a reader copies is `<plugin id>.<action id>`, so it drifts the
    // moment either half moves. Two of them disagreeing is worse than one alone: the
    // reader's keybinding silently does nothing.
    let parsed = manifest();
    let expected = format!(
        "{}.{}",
        parsed["id"].as_str().unwrap(),
        parsed["actions"].as_array().unwrap()[0]["id"]
            .as_str()
            .unwrap()
    );
    let readme = read("README.md");
    assert!(
        readme.contains(&expected),
        "the README does not name the action {}",
        expected
    );
    assert!(
        readme.contains("type = \"plugin_action\""),
        "the README must document the plugin_action form"
    );
}

#[test]
fn the_readme_keeps_the_shell_binding_as_a_fallback_with_its_reason() {
    // The shell form still works and some people will want it, but its absolute-path
    // requirement is not arbitrary: a type = "shell" process is handed no
    // HERDR_PLUGIN_ROOT to resolve a relative path against. Documenting the rule
    // without the reason invites somebody to "simplify" it back to a relative path.
    let readme = read("README.md");
    assert!(readme.contains("type = \"shell\""));
    assert!(
        readme.contains("HERDR_PLUGIN_ROOT"),
        "the README must say why the shell form needs an absolute path"
    );
}

#[test]
fn the_readme_states_the_same_herdr_floor_as_the_manifest() {
    // min_herdr_version is a promise made to somebody who has not installed this
    // yet, and the README repeats it in prose, so it drifts the moment one of the
    // two moves. Two numbers that disagree are worse than either alone: one of
    // them is telling a reader their Herdr is new enough when it is not.
    let floor = manifest()["min_herdr_version"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        read("README.md").contains(&format!("Requires Herdr {} or newer", floor)),
        "the README does not state the floor {}",
        floor
    );
}

#[test]
fn the_manifest_version_matches_the_crate_version() {
    assert_eq!(
        manifest()["version"].as_str(),
        Some(env!("CARGO_PKG_VERSION")),
        "herdr-plugin.toml and Cargo.toml disagree about the version"
    );
}

#[test]
fn the_plugin_id_is_unchanged() {
    // A rename would orphan nothing now that the config lives outside the
    // plugin config directory, but the README and the picker's default both name
    // this id, so it is pinned rather than assumed.
    assert_eq!(
        manifest()["id"].as_str(),
        Some("mikebronner.agentic-panes-layout")
    );
}

/// The `command` of one manifest entry, as an argv list.
fn argv(entry: &toml::Value) -> Vec<String> {
    entry["command"]
        .as_array()
        .expect("an entry needs a command")
        .iter()
        .map(|c| c.as_str().unwrap().to_string())
        .collect()
}

/// The `platforms` an entry declares, overriding the manifest's own list.
fn platforms(entry: &toml::Value) -> Vec<String> {
    entry["platforms"]
        .as_array()
        .unwrap_or_else(|| panic!("{:?} declares no platforms", argv(entry)))
        .iter()
        .map(|c| c.as_str().unwrap().to_string())
        .collect()
}

fn entries(section: &str) -> Vec<toml::Value> {
    manifest()[section]
        .as_array()
        .unwrap_or_else(|| panic!("[[{}]] must be an array", section))
        .clone()
}

/// Every platform the manifest claims a user can install this on.
fn declared_platforms() -> Vec<String> {
    manifest()["platforms"]
        .as_array()
        .expect("platforms must be an array")
        .iter()
        .map(|c| c.as_str().unwrap().to_string())
        .collect()
}

#[test]
fn the_manifest_declares_a_build_step_for_every_platform_it_claims() {
    // [[build]] runs once during `herdr plugin install owner/repo`, before Herdr
    // registers the plugin. Without it, somebody installing from GitHub has their FIRST
    // worktree creation stall for a minute inside an event hook while cargo compiles.
    //
    // It does NOT run on `plugin link` and does NOT run on update, both verified; see
    // docs/design.md. That is why bin/launcher still builds on demand, and why this test
    // does not license removing it.
    //
    // ⚠️ Counted per platform rather than once, because the shim is declared twice now:
    // `["sh", ...]` cannot run on Windows and `["powershell", ...]` cannot run anywhere
    // else. A platform with no build step installs a plugin with no binary, and two for
    // one platform is two builds racing.
    for platform in declared_platforms() {
        let building: Vec<Vec<String>> = entries("build")
            .iter()
            .filter(|entry| platforms(entry).contains(&platform))
            .map(argv)
            .collect();
        assert_eq!(
            building.len(),
            1,
            "a platform with no build step installs a plugin with no binary, and two \
             race: {} has {:?}",
            platform,
            building
        );
        assert!(
            building[0].iter().any(|a| a == "--install"),
            "the flag names the calling context, and without it the install path asks a \
             socket that is not listening yet: {:?}",
            building[0]
        );
    }
}

#[test]
fn the_manifest_declares_a_startup_step_for_every_platform_it_claims() {
    // [[startup]] runs once per enabled plugin at every server start, and again on live
    // handoff.
    //
    // That it fires for a LINKED plugin is the case that matters here, and the
    // documentation only implies it by saying "each enabled plugin" without drawing a
    // line. It was measured twice on 0.9.0 rather than left as that inference: once
    // here, and once independently by the recent-spaces session. Both saw the marker
    // written exactly once after a server restart, never on the link itself.
    //
    // ⚠️ It carries no `--install`, and that is the whole difference between the two
    // sections. Without the flag the shim asks Herdr what kind of install this is, and a
    // local working tree compiles rather than fetching a binary built from somebody
    // else's commit.
    for platform in declared_platforms() {
        let (restoring, starting): (Vec<Vec<String>>, Vec<Vec<String>>) = entries("startup")
            .iter()
            .filter(|entry| platforms(entry).contains(&platform))
            .map(argv)
            .partition(|argv| argv.iter().any(|a| a == "--restore"));
        assert_eq!(starting.len(), 1, "{} has {:?}", platform, starting);
        assert!(
            !starting[0].iter().any(|a| a == "--install"),
            "a startup that claimed the install context would fetch a binary into a \
             developer's working tree: {:?}",
            starting[0]
        );
        assert_eq!(restoring.len(), 1, "{} has {:?}", platform, restoring);
    }
}

#[test]
fn the_build_and_startup_steps_differ_only_by_the_context_flag() {
    // Three copies of the cargo discovery logic across these plugins is already a
    // concern; a fourth inside this repository would be worse. Both sections point at one
    // shim, and the only thing that separates them is the flag naming which context is
    // calling. Anything else between them is a second definition of how to build.
    for platform in declared_platforms() {
        let of = |section: &str| -> Vec<String> {
            entries(section)
                .iter()
                .find(|entry| platforms(entry).contains(&platform))
                .map(argv)
                .unwrap_or_else(|| panic!("no {} step for {}", section, platform))
        };
        let build = of("build");
        let startup = of("startup");
        let without_flag: Vec<String> = build
            .iter()
            .filter(|a| *a != "--install")
            .cloned()
            .collect();
        assert_eq!(
            without_flag, startup,
            "the two sections must name one shim: {:?} against {:?}",
            build, startup
        );
    }
}

#[test]
fn every_platform_the_manifest_claims_is_served_by_a_shim_it_can_run() {
    // `sh` cannot run on Windows at all, so a shim declared for the wrong platform never
    // executes and the asset built for that user is unreachable. That is the failure that
    // couples declaring the platform to publishing its assets.
    let interpreters = [("macos", "sh"), ("linux", "sh"), ("windows", "powershell")];
    for platform in declared_platforms() {
        let (_, interpreter) = interpreters
            .iter()
            .find(|(name, _)| *name == platform)
            .unwrap_or_else(|| panic!("no interpreter is known for {}", platform));
        for section in ["build", "startup"] {
            for entry in entries(section) {
                if !platforms(&entry).contains(&platform) {
                    continue;
                }
                assert_eq!(
                    &argv(&entry)[0],
                    interpreter,
                    "{} on {} runs an interpreter that platform does not have",
                    section,
                    platform
                );
            }
        }
    }
}

#[test]
fn windows_is_claimed_because_the_release_publishes_assets_for_it() {
    // The release workflow builds all six targets or none, so holding the declaration
    // back would publish two assets nobody can install. recent-spaces records the same
    // decision in its own manifest, and the two are one decision rather than two.
    assert!(
        declared_platforms().contains(&"windows".to_string()),
        "the release publishes Windows assets, so the platform has to be reachable"
    );
}

#[test]
fn every_shim_the_manifest_names_is_actually_there() {
    // Herdr dispatches these by path. A name that no file answers is a plugin that
    // registers and then does nothing, and the PowerShell half is the one nobody here can
    // run — so its existence is the only thing that can be checked at all.
    for section in ["build", "startup", "actions", "panes"] {
        for entry in entries(section) {
            let command = argv(&entry);
            let named = command
                .iter()
                .find(|a| a.starts_with("bin/"))
                .unwrap_or_else(|| panic!("{} names no shim: {:?}", section, command));
            assert!(
                root().join(named).is_file(),
                "Herdr dispatches this and finds nothing: {}",
                named
            );
        }
    }
}

#[test]
fn the_manifest_declares_exactly_the_sections_that_were_argued_for() {
    // The manifest's shape, pinned. Every section here was a decision: [[build]] for a
    // GitHub install, [[startup]] for a server start, [[actions]] for the keybinding,
    // [[panes]] for the two popups, [[events]] for the hook. A section appearing without
    // an argument behind it is what this catches.
    let parsed = manifest();
    let mut sections: Vec<&str> = parsed
        .keys()
        .filter(|k| parsed[*k].is_array())
        .map(|k| k.as_str())
        .collect();
    sections.sort();
    assert_eq!(
        sections,
        vec![
            "actions",
            "build",
            "events",
            "panes",
            "platforms",
            "startup"
        ]
    );
}

#[test]
fn the_cargo_search_lives_in_one_file_and_every_other_shim_delegates_to_it() {
    // The cargo search moved into bin/find-cargo when bin/ came from the kit, and it is
    // its own file for a reason worth keeping: a test can replace it with one that finds
    // nothing, which is the only way to exercise the no-toolchain path on a machine that
    // has a toolchain.
    //
    // What this pins is that there is still exactly one copy. Two would drift, and a fix
    // to the rustup directory would land in one of them.
    let finder = read("bin/find-cargo");
    assert!(
        finder.contains("/opt/homebrew/opt/rustup/bin/cargo"),
        "the absolute search has to be here, because launchd's PATH reaches none of it"
    );

    for other in ["bin/build", "bin/launcher", "bin/on-event"] {
        assert!(
            !read(other).contains("rustup/bin/cargo"),
            "{} carries a second copy of the cargo search",
            other
        );
    }
    assert!(
        read("bin/build").contains("bin/find-cargo"),
        "bin/build must ask the one file that knows"
    );
    assert!(
        read("bin/build").contains("CARGO_DIR"),
        "the rustup PATH fix belongs beside the cargo invocation"
    );
    assert!(
        read("bin/launcher").contains("bin/build"),
        "the launcher must delegate the build rather than compiling itself"
    );
}

#[test]
fn the_manifest_declares_exactly_the_two_popups_that_exist() {
    // plugin.pane.open names an entrypoint from [[panes]], so a missing or renamed
    // entry means that popup never opens. For the confirmation that means an unaskable
    // question, which answers "change nothing" and would silently stop rebuilds from
    // ever closing an agent pane. For the issues popup it means a broken config goes
    // back to being invisible, which is the thing it was added to prevent.
    //
    // Pinned to the exact list rather than a membership check, for the same reason the
    // event list is: the value is catching an entry nobody argued for.
    let parsed = manifest();
    let panes = parsed["panes"]
        .as_array()
        .expect("[[panes]] must be an array");
    // ⚠️ The two ids are the kit's own entrypoint names now, not this plugin's. `dialog`
    // is what `dialog::ask` puts in the request and `issues` is what the kit's `report`
    // module fixes, so declaring anything else here opens nothing. The list is still
    // pinned exactly rather than checked for membership, for the same reason the event
    // list is: the value is catching an entry nobody argued for.
    let ids: Vec<&str> = panes.iter().map(|p| p["id"].as_str().unwrap()).collect();
    assert_eq!(
        ids,
        vec![
            agent_layout::confirm::PANE_ENTRYPOINT,
            agent_layout::issues::PANE_ENTRYPOINT,
        ]
    );
    assert_eq!(ids, vec!["dialog", "issues"]);

    for pane in panes {
        assert_eq!(
            pane["placement"].as_str(),
            Some("popup"),
            "{:?}",
            pane["id"]
        );
        // Herdr accepts width and height only when placement is popup.
        assert!(pane.get("width").is_some(), "a popup needs a width");
        assert!(pane.get("height").is_some(), "a popup needs a height");
        assert!(
            pane.get("title").is_some(),
            "Herdr draws the title on the frame, so every popup has one"
        );
    }

    assert_eq!(argv(&panes[0]), vec!["sh", "bin/launcher", "--confirm"]);
    assert_eq!(argv(&panes[1]), vec!["sh", "bin/launcher", "--issues"]);
}

#[test]
fn neither_popup_is_doubled_for_windows_however_the_build_steps_are() {
    // 🚨 Measured against a live Herdr 0.9.0 by a sibling plugin: two [[panes]] entries
    // sharing an id are refused even when their `platforms` lists are disjoint, the whole
    // manifest then fails to load, and Herdr serves a cached OLDER copy. The plugin keeps
    // working as an earlier version with nothing saying so, which is worse than a refusal.
    //
    // So the doubling that is correct on [[build]] and [[startup]] is fatal here. The
    // accepted cost is that neither popup opens on Windows, which is recorded in the
    // manifest beside the panes rather than only here.
    for pane in entries("panes") {
        assert!(
            pane.get("platforms").is_none(),
            "a pane must not declare platforms: {:?}",
            pane["id"]
        );
    }
    let ids: Vec<String> = entries("panes")
        .iter()
        .map(|p| p["id"].as_str().unwrap().to_string())
        .collect();
    let mut unique = ids.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(
        unique.len(),
        ids.len(),
        "a duplicate pane id makes the whole manifest fail to load: {:?}",
        ids
    );
}

#[test]
fn every_popup_entrypoint_the_code_opens_is_one_the_manifest_declares() {
    // A drift between a constant and the manifest opens nothing, and both popups fail
    // quietly when that happens.
    let parsed = manifest();
    let declared: Vec<&str> = parsed["panes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect();
    for used in [
        agent_layout::confirm::PANE_ENTRYPOINT,
        agent_layout::issues::PANE_ENTRYPOINT,
    ] {
        assert!(
            declared.contains(&used),
            "the code opens \"{}\" but the manifest declares {:?}",
            used,
            declared
        );
    }
}

// ---------------------------------------------------------------------------
// The shim and the hook.
// ---------------------------------------------------------------------------

#[test]
fn every_shim_sh_dispatches_carries_the_executable_bit() {
    // bin/on-event execs the launcher, the keybinding runs it directly, and the launcher
    // runs bin/build, which runs bin/find-cargo. A lost bit on any of them breaks an
    // entry path, and the kit's sync is what sets them rather than each plugin.
    use std::os::unix::fs::PermissionsExt;
    for shim in [
        "bin/launcher",
        "bin/build",
        "bin/find-cargo",
        "bin/on-event",
    ] {
        let mode = std::fs::metadata(root().join(shim))
            .unwrap()
            .permissions()
            .mode();
        assert_ne!(mode & 0o100, 0, "{} is not executable", shim);
    }
}

#[test]
fn the_build_does_not_assume_cargo_is_on_the_path() {
    // Herdr's server runs under launchd with PATH=/usr/bin:/bin:/usr/sbin:/sbin, and
    // cargo is not on it. A build that only ran `cargo` would work in a developer's shell
    // and fail on every real event. The search reads absolute locations, and it lives in
    // bin/find-cargo since bin/ came from the kit.
    let finder = read("bin/find-cargo");
    assert!(
        finder.contains("/opt/homebrew/opt/rustup/bin/cargo"),
        "the search must reach the homebrew rustup location"
    );
    assert!(
        finder.contains(".cargo/bin/cargo"),
        "the search must reach the rustup default location"
    );
}

#[test]
fn a_missing_toolchain_is_reported_rather_than_failing_silently() {
    // The README states cargo as a requirement for a source build, so the message that
    // fires when it is absent has to say what to do about it.
    //
    // ⚠️ The wording is the kit's now, and it says more than this plugin's did: a user
    // reaching this has no published binary either, so it offers the rustup command
    // before it offers `cargo build`.
    let build = read("bin/build");
    assert!(build.contains("no Rust toolchain here"), "{}", build);
    assert!(build.contains("cargo build --release"), "{}", build);
    assert!(
        build.contains("sh.rustup.rs"),
        "somebody with no toolchain needs the command that installs one: {}",
        build
    );
}

#[test]
fn the_shim_puts_cargos_own_directory_on_the_path_it_builds_with() {
    // A real bug, found by a cold-start run under the launchd PATH. Locating cargo
    // by absolute path is not enough: `cargo` is a rustup shim that execs `rustc`
    // from its own directory, so a build under PATH=/usr/bin:/bin:/usr/sbin:/sbin
    // died with "could not execute process `rustc -vV` (never executed)".
    //
    // Tested behaviourally rather than by grep: a fake cargo records the PATH it was
    // handed, so this reddens if the export is dropped even when the line still
    // looks right.
    let dir = TempDir::new();
    let plugin_root = dir.join("plugin");
    let toolchain = dir.join("toolchain");
    std::fs::create_dir_all(plugin_root.join("src")).unwrap();
    std::fs::create_dir_all(plugin_root.join("bin")).unwrap();
    std::fs::create_dir_all(&toolchain).unwrap();
    std::fs::write(plugin_root.join("src/main.rs"), "").unwrap();
    std::fs::write(plugin_root.join("Cargo.lock"), "").unwrap();

    // 🔑 bin/common reads exactly two facts out of the plugin's own files: the binary's
    // name from Cargo.toml's [[bin]], and the plugin's own name from herdr-plugin.toml's
    // top-level id. Nothing is substituted at sync time, so a fixture plugin has to carry
    // both or the shims cannot say what they are building.
    std::fs::write(
        plugin_root.join("Cargo.toml"),
        "[package]\nname = \"fixture\"\n\n[[bin]]\nname = \"agent-layout\"\n",
    )
    .unwrap();
    std::fs::write(
        plugin_root.join("herdr-plugin.toml"),
        "id = \"fixture.agent-layout\"\nversion = \"0.0.0\"\n",
    )
    .unwrap();

    // 🚨 The developer override, and it is what makes this test about compiling. Without
    // it bin/build would try to fetch a published asset first, and this test would be
    // measuring the network rather than the PATH cargo is handed.
    std::fs::write(plugin_root.join("BUILD_FROM_SOURCE"), "").unwrap();

    // The launcher delegates the build, and bin/build sources two more of the kit's
    // files, so all four have to be there.
    for shim in ["launcher", "build", "common", "progress", "find-cargo"] {
        std::fs::copy(
            root().join("bin").join(shim),
            plugin_root.join("bin").join(shim),
        )
        .unwrap();
        set_executable(&plugin_root.join("bin").join(shim));
    }

    let recorded = dir.join("seen-path");
    let fake_cargo = toolchain.join("cargo");
    std::fs::write(
        &fake_cargo,
        format!(
            "#!/bin/sh\nprintf '%s' \"$PATH\" > {}\n\
             mkdir -p {}/target/release\n\
             printf '#!/bin/sh\\nexit 0\\n' > {}/target/release/agent-layout\n\
             chmod 755 {}/target/release/agent-layout\n",
            recorded.display(),
            plugin_root.display(),
            plugin_root.display(),
            plugin_root.display()
        ),
    )
    .unwrap();
    set_executable(&fake_cargo);

    let output = std::process::Command::new(plugin_root.join("bin/launcher"))
        .env_clear()
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .env("HOME", dir.path())
        .env("CARGO", &fake_cargo)
        .env("HERDR_PLUGIN_ROOT", &plugin_root)
        .output()
        .expect("cannot run the launcher");
    assert!(
        output.status.success(),
        "the launcher did not build and exec: {}",
        String::from_utf8_lossy(&output.stderr)
    );

    let seen = std::fs::read_to_string(&recorded).expect("the fake cargo never ran");
    assert!(
        seen.split(':').any(|p| p == toolchain.to_str().unwrap()),
        "cargo's own directory is not on the build PATH: {}",
        seen
    );
}

fn set_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let mut perms = std::fs::metadata(path).unwrap().permissions();
    perms.set_mode(0o755);
    std::fs::set_permissions(path, perms).unwrap();
}

/// A throwaway directory under /private/tmp, for the shim test above.
struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new() -> TempDir {
        // Unique per call. Keyed on the pid alone, two of these in one process would
        // share a directory and the first `new` would delete the second's contents.
        static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let path = PathBuf::from(format!(
            "/private/tmp/agent-layout-shim-{}-{}",
            std::process::id(),
            n
        ));
        let _ = std::fs::remove_dir_all(&path);
        std::fs::create_dir_all(&path).unwrap();
        TempDir { path }
    }

    fn path(&self) -> &Path {
        &self.path
    }

    fn join(&self, name: &str) -> PathBuf {
        self.path.join(name)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[test]
fn the_hook_acts_on_both_worktree_events_and_passes_the_event_flag() {
    // worktree.opened used to be subscribed as log-only instrumentation while a design
    // question was open. It is resolved: opening a workspace lays it out, because that
    // is what the plugin is for.
    //
    // Measured on 0.9.0 that the two events are disjoint per action, which is what makes
    // a second ACTING subscription safe: `worktree create` emits only worktree.created,
    // with and without --focus, and `worktree open` emits only worktree.opened. Two
    // concurrent runs splitting one pane cannot arise from a single action.
    //
    // The event flag is what makes the binary target the workspace the payload names.
    // Dropping it would lay out the focused workspace instead, which on the UI
    // new_worktree path is not yet the new one when the event fires.
    let hook = read("bin/on-event");
    for event in ["worktree.created", "worktree.opened"] {
        assert!(hook.contains(event), "the hook must act on {}", event);
    }
    assert!(
        hook.contains("--from-event"),
        "the event flag must be passed"
    );
}

/// Run `bin/on-event` for real, against a stub layout binary.
///
/// Reading the hook's text proves it mentions an event; running it proves it acts on
/// one. Mutation testing found that gap: changing which events the hook accepts left
/// every test green, because nothing executed the script.
fn run_hook(event: Option<&str>) -> String {
    let dir = TempDir::new();
    std::fs::create_dir_all(dir.join("bin")).unwrap();
    let stub = dir.join("bin/launcher");
    std::fs::write(&stub, "#!/bin/sh\nprintf 'HANDED-OFF %s\\n' \"$*\"\n").unwrap();
    set_executable(&stub);

    let mut command = std::process::Command::new("sh");
    command
        .arg("bin/on-event")
        .current_dir(root())
        .env_clear()
        .env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin")
        .env("HERDR_PLUGIN_ROOT", dir.path());
    if let Some(event) = event {
        command.env("HERDR_PLUGIN_EVENT", event);
    }
    let out = command.output().expect("cannot run the hook");
    assert_eq!(
        out.status.code(),
        Some(0),
        "the hook must never exit non-zero: Herdr would record it as a failed plugin \
         command, and \"this event was not mine\" is not a failure"
    );
    String::from_utf8_lossy(&out.stdout).to_string()
}

#[test]
fn the_hook_hands_off_for_both_worktree_events() {
    // Both act now. worktree.opened used to be log-only instrumentation.
    for event in ["worktree.created", "worktree.opened"] {
        let out = run_hook(Some(event));
        assert!(
            out.contains("HANDED-OFF"),
            "{} must reach the layout: {:?}",
            event,
            out
        );
        assert!(
            out.contains("--from-event"),
            "{} must carry the event flag: {:?}",
            event,
            out
        );
    }
}

#[test]
fn the_hook_ignores_every_other_event() {
    // A subscription nobody argued for must not act even if it somehow reaches the
    // hook, and neither must a missing variable.
    for event in [
        Some("workspace.created"),
        Some("workspace.focused"),
        Some("worktree.removed"),
        Some(""),
        None,
    ] {
        let out = run_hook(event);
        assert!(
            !out.contains("HANDED-OFF"),
            "{:?} must not reach the layout: {:?}",
            event,
            out
        );
    }
}

#[test]
fn no_python_remains_anywhere_in_the_repository() {
    // The suite and both scripts were Python or shelled out to it. The whole point
    // of the rewrite is that the plugin is one Rust binary behind one sh shim, so a
    // stray .py file or a python3 call is a regression rather than a leftover.
    let mut offenders = Vec::new();
    walk(&root(), &mut |path| {
        let display = path.strip_prefix(root()).unwrap().display().to_string();
        if display.starts_with("target/") || display.starts_with(".git/") {
            return;
        }
        if display.ends_with(".py") || display.contains("__pycache__") {
            offenders.push(display.clone());
            return;
        }
        if matches!(
            display.as_str(),
            "bin/launcher" | "bin/on-event" | "herdr-plugin.toml"
        ) {
            let text = std::fs::read_to_string(path).unwrap_or_default();
            if text.contains("python") {
                offenders.push(format!("{} calls python", display));
            }
        }
    });
    assert!(offenders.is_empty(), "{:?}", offenders);
}

fn walk(dir: &Path, seen: &mut impl FnMut(&Path)) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let name = entry.file_name();
            if name == "target" || name == ".git" {
                continue;
            }
            walk(&path, seen);
        } else {
            seen(&path);
        }
    }
}

// ---------------------------------------------------------------------------
// Documentation drift.
// ---------------------------------------------------------------------------

#[test]
fn the_readme_documents_the_config_file_by_name() {
    let readme = read("README.md");
    for needle in [
        "agent-layout.toml",
        "[[projects]]",
        "socket",
        "cargo build --release",
        "docs/configuration.md",
    ] {
        assert!(
            readme.contains(needle),
            "the README never mentions {}",
            needle
        );
    }
}

#[test]
fn no_document_still_tells_the_reader_to_set_a_removed_variable() {
    // The plugin's config directory file is dropped with no fallback, and every
    // AGENT_LAYOUT_* variable with it. A doc that still tells the reader to set one
    // sends them to edit something nothing reads, which is worse than saying
    // nothing.
    //
    // What is checked is an ASSIGNMENT, not a mention. Naming the removed variables
    // is exactly what an upgrade note has to do, and a blunt "never appears" rule
    // would forbid the one sentence a 0.2.x user most needs to read.
    for name in [
        "README.md",
        "docs/design.md",
        "docs/herdr-behaviour.md",
        "docs/open-questions.md",
        "docs/configuration.md",
    ] {
        let text = read(name);
        let offenders: Vec<&str> = text
            .lines()
            .filter(|line| {
                let trimmed = line.trim();
                trimmed.starts_with("AGENT_LAYOUT_") && trimmed.contains('=')
            })
            .collect();
        assert!(
            offenders.is_empty(),
            "{} still tells the reader to set a removed variable: {:?}",
            name,
            offenders
        );
    }
}

#[test]
fn the_assignment_check_really_finds_an_assignment() {
    // A canary on the test above. Without it, a broken filter would pass on every
    // file whether or not the stale instructions were really gone.
    let planted = "some prose\nAGENT_LAYOUT_KIND=claude\nmore prose\n";
    let found: Vec<&str> = planted
        .lines()
        .filter(|line| {
            let trimmed = line.trim();
            trimmed.starts_with("AGENT_LAYOUT_") && trimmed.contains('=')
        })
        .collect();
    assert_eq!(found, vec!["AGENT_LAYOUT_KIND=claude"]);
}

#[test]
fn the_documentation_that_replaced_the_comments_exists() {
    // Deleting a comment is only safe because its content moved. A docs file going
    // missing must redden here rather than at the next reader.
    for name in [
        "docs/design.md",
        "docs/herdr-behaviour.md",
        "docs/open-questions.md",
        "docs/configuration.md",
    ] {
        let path = root().join(name);
        assert!(path.is_file(), "{} is missing", name);
        assert!(
            std::fs::metadata(&path).unwrap().len() > 1000,
            "{} is too short to hold what it replaced",
            name
        );
    }
}

#[test]
fn the_one_shell_file_this_plugin_still_owns_carries_no_comments() {
    // Not style policing. The rationale lives in docs/, and a comment creeping back into a
    // script was the first step to two copies of it disagreeing.
    //
    // 🔻 **The rule now reaches one file, and the two it lost are worth naming.**
    //
    // Everything in bin/ except this hook comes from the kit and is byte-identical in
    // three plugins. Those files are deliberately comment-heavy: the kit's whole argument
    // is that a `diff` between two plugins' bin/ directories shows drift and nothing else,
    // and `sync_bin.py --check` in CI compares them byte for byte.
    // That is a strictly stronger guard than a comment ban against the failure the ban was
    // for, so the ban would now only forbid the kit from explaining itself.
    //
    // herdr-plugin.toml is the other one, and it is a deliberate reversal. The manifest is
    // where the Windows declaration, the doubled build steps and the undoubled panes each
    // have to record *why* — the pane rule especially, because doubling a pane id makes
    // Herdr serve a cached older manifest with nothing saying so. Both sibling plugins
    // carry the same reasoning in the same place.
    let name = "bin/on-event";
    let offenders: Vec<(usize, String)> = read(name)
        .lines()
        .enumerate()
        .map(|(i, line)| (i + 1, line.to_string()))
        .filter(|(n, line)| {
            line.trim_start().starts_with('#') && !(*n == 1 && line.starts_with("#!"))
        })
        .collect();
    assert!(
        offenders.is_empty(),
        "{} carries comments; move the content into docs/: {:?}",
        name,
        offenders
    );
}

#[test]
fn the_comment_check_really_finds_a_comment() {
    // A canary on the test above, which would pass just as happily if the filter
    // were broken. It also pins the two exemptions: a line-1 shebang is not a
    // comment, and an indented comment is.
    let planted = "#!/bin/sh\ntrue\n    # an indented comment\n# a bare one\n";
    let found: Vec<usize> = planted
        .lines()
        .enumerate()
        .map(|(i, line)| (i + 1, line))
        .filter(|(n, line)| {
            line.trim_start().starts_with('#') && !(*n == 1 && line.starts_with("#!"))
        })
        .map(|(n, _)| n)
        .collect();
    assert_eq!(found, vec![3, 4]);
}

#[test]
fn the_gitignore_keeps_the_build_directory_out_of_the_repository() {
    let ignore = read(".gitignore");
    assert!(ignore.lines().any(|l| l.trim() == "/target"));
}

const CI_WORKFLOW: &str = ".github/workflows/ci.yml";

#[test]
fn the_kit_is_a_path_dependency_inside_this_repository() {
    let parsed = read("Cargo.toml").parse::<toml::Table>().unwrap();
    for (section, name) in [
        ("dependencies", "herdr-plugin-kit"),
        ("build-dependencies", "herdr-plugin-kit-build"),
    ] {
        let entry = parsed[section][name]
            .as_table()
            .unwrap_or_else(|| panic!("{} names {} without a table", section, name));
        assert_eq!(
            entry.get("path").and_then(|path| path.as_str()),
            Some(format!("../crates/{}", name).as_str()),
            "the plugin builds against the kit in this repository: {:?}",
            entry
        );
        for key in entry.keys() {
            assert!(
                key == "path" || key == "features",
                "a git, tag, branch or rev key beside the path pins a kit outside this \
                 repository: {} has {}",
                name,
                key
            );
        }
        assert!(
            root()
                .join(format!("../crates/{}/Cargo.toml", name))
                .is_file(),
            "{} points at a kit crate that is not there",
            name
        );
    }
}

#[test]
fn ci_runs_the_shim_check_from_the_templates_in_this_repository() {
    let ci = workflow_steps(CI_WORKFLOW);
    assert!(
        ci.contains("python3 ../templates/sync_bin.py . --check"),
        "{} is missing the bin/ sync check",
        CI_WORKFLOW
    );
}

#[test]
fn ci_is_triggered_by_a_push_as_well_as_a_pull_request() {
    // 🪤 When a pull request cannot compute a merge ref against main, Actions skips its
    // pull_request workflows entirely — no run, no error, and the checks never appear.
    let triggers: Vec<String> = read(CI_WORKFLOW)
        .lines()
        .map(|line| line.trim().to_string())
        .skip_while(|line| line != "on:")
        .take_while(|line| line != "jobs:")
        .collect();
    for event in ["push:", "pull_request:"] {
        assert!(
            triggers.contains(&event.to_string()),
            "{:?} does not carry {}",
            triggers,
            event
        );
    }
}

/// Everything a workflow actually runs: the lines below `jobs:`, comments stripped.
///
/// ⚠️ Stripping comments is not leniency, it is what makes these tests about behaviour.
/// A workflow explaining that it deliberately does not name an asset would otherwise fail
/// a test looking for the name, which would push the reasoning out of the file that needs
/// it. Starting below `jobs:` matters for the same class of reason: `on: release:` and a
/// job called `release` are different things with the same word.
fn workflow_steps(workflow: &str) -> String {
    let text = read(workflow);
    let body: Vec<&str> = text
        .lines()
        .skip_while(|line| *line != "jobs:")
        .skip(1)
        .filter(|line| !line.trim_start().starts_with('#'))
        .collect();
    assert!(!body.is_empty(), "{} declares no jobs at all", workflow);
    body.join("\n")
}
