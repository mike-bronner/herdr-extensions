//! `--version`: what this binary is, and whether it matches the manifest.
//!
//! It exists because a running binary was found two commits behind its source. The
//! manifest Herdr held was current, the compiled artifact was not, and two features were
//! registered without actually running. Diagnosing that took three commands and an
//! inference; it should take one.
//!
//! The crate version alone would not have caught it. Under this repository's release
//! convention the version only moves on a release commit, so the stale binary and the
//! current manifest both read 0.3.0. The commit is what tells them apart within a
//! release, and the manifest comparison is what tells them apart across one.

mod support;

use std::process::Command;

use support::*;

fn version(extra: &[(&str, &str)]) -> (String, i32) {
    let mut command = Command::new(env!("CARGO_BIN_EXE_agent-layout"));
    command
        .arg("--version")
        .env_clear()
        .env("PATH", LAUNCHD_PATH);
    for (k, v) in extra {
        command.env(k, v);
    }
    let out = command.output().expect("cannot run the binary");
    (
        String::from_utf8_lossy(&out.stdout).to_string(),
        out.status.code().unwrap_or(-1),
    )
}

#[test]
fn it_reports_the_crate_version_the_commit_and_the_build_time() {
    let (shown, code) = version(&[]);
    assert_eq!(code, 0, "{}", shown);

    let first = shown.lines().next().unwrap_or_default();
    assert!(
        first.contains(env!("CARGO_PKG_VERSION")),
        "the crate version must appear: {:?}",
        first
    );
    assert!(first.contains("built "), "{:?}", first);
    // An ISO 8601 UTC instant, not a locale-dependent string somebody has to interpret.
    assert!(
        first.contains('T') && first.contains('Z'),
        "the build time must be ISO 8601 UTC: {:?}",
        first
    );
}

#[test]
fn the_build_time_is_a_real_date_rather_than_the_epoch() {
    // The date maths is hand-rolled to avoid a crate for one line of output, so it is
    // worth pinning that it produces a plausible instant rather than 1970.
    let (shown, _) = version(&[]);
    let first = shown.lines().next().unwrap_or_default();
    let year: i32 = first
        .split("built ")
        .nth(1)
        .and_then(|s| s.get(..4))
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    assert!(
        (2026..2100).contains(&year),
        "implausible build year in {:?}",
        first
    );
}

#[test]
fn the_commit_is_reported_and_is_not_empty() {
    // Either a real short hash or the word `unknown`. Both are answers; an empty field
    // would be neither.
    let (shown, _) = version(&[]);
    let first = shown.lines().next().unwrap_or_default();
    let commit = first
        .split('(')
        .nth(1)
        .and_then(|s| s.split(',').next())
        .unwrap_or("")
        .trim()
        .to_string();
    assert!(!commit.is_empty(), "{:?}", first);
    assert!(
        commit == "unknown" || commit.chars().next().is_some_and(|c| c.is_ascii_hexdigit()),
        "expected a short hash or `unknown`, got {:?}",
        commit
    );
}

#[test]
fn it_reports_the_manifest_version_from_disk() {
    // A different fact from the crate version, not a duplicate of it. CARGO_PKG_VERSION
    // is baked in at compile time; this is read at run time, and it is what Herdr itself
    // reads to decide what the plugin is.
    let dir = TempDir::new();
    std::fs::write(
        dir.join("herdr-plugin.toml"),
        "id = \"x\"\nversion = \"9.9.9\"\n",
    )
    .unwrap();
    let (shown, code) = version(&[("HERDR_PLUGIN_ROOT", dir.path().to_str().unwrap())]);
    assert_eq!(code, 0, "{}", shown);
    assert!(shown.contains("manifest 9.9.9"), "{}", shown);
    assert!(
        shown.contains(&dir.join("herdr-plugin.toml").display().to_string()),
        "it must say WHERE it read that from: {}",
        shown
    );
}

#[test]
fn a_binary_older_than_its_manifest_is_called_stale_outright() {
    // Mike's failure, one release later. The manifest moves on a release commit and the
    // binary does not get rebuilt, so the two numbers diverge. Saying it plainly beats
    // printing two numbers and leaving the reader to compare them, which invites a bug
    // report rather than a diagnosis.
    let dir = TempDir::new();
    std::fs::write(
        dir.join("herdr-plugin.toml"),
        "id = \"x\"\nversion = \"99.0.0\"\n",
    )
    .unwrap();
    let (shown, code) = version(&[("HERDR_PLUGIN_ROOT", dir.path().to_str().unwrap())]);
    assert_eq!(code, 0, "a stale binary still reports rather than failing");
    assert!(shown.contains("STALE"), "{}", shown);
    assert!(shown.contains(env!("CARGO_PKG_VERSION")), "{}", shown);
    assert!(shown.contains("99.0.0"), "{}", shown);
    assert!(
        shown.contains("cargo build --release"),
        "it must say what to do about it: {}",
        shown
    );
}

#[test]
fn matching_versions_are_not_called_stale() {
    let dir = TempDir::new();
    std::fs::write(
        dir.join("herdr-plugin.toml"),
        format!("id = \"x\"\nversion = \"{}\"\n", env!("CARGO_PKG_VERSION")),
    )
    .unwrap();
    let (shown, _) = version(&[("HERDR_PLUGIN_ROOT", dir.path().to_str().unwrap())]);
    assert!(!shown.contains("STALE"), "{}", shown);
}

#[test]
fn each_manifest_failure_says_which_one_it_is() {
    // These used to collapse into one message, "manifest unknown", which tells somebody
    // troubleshooting nothing about which of four situations they are in. Troubleshooting
    // is the use this line was endorsed for.
    //
    // The strings match the sibling plugin so the two agree, since the same format was
    // asked for in both.
    let dir = TempDir::new();
    let manifest = dir.join("herdr-plugin.toml");
    let root = dir.path().to_str().unwrap().to_string();

    let (shown, code) = version(&[("HERDR_PLUGIN_ROOT", &root)]);
    assert_eq!(code, 0, "{}", shown);
    assert!(shown.contains("manifest unreadable at"), "{}", shown);

    std::fs::write(&manifest, "this is not toml [[[\n").unwrap();
    let (shown, code) = version(&[("HERDR_PLUGIN_ROOT", &root)]);
    assert_eq!(code, 0, "{}", shown);
    assert!(shown.contains("manifest unparsed at"), "{}", shown);

    // The fifth case, which the sibling's three strings do not cover: a manifest that
    // reads and parses perfectly and simply has no version in it.
    std::fs::write(&manifest, "id = \"x\"\n").unwrap();
    let (shown, code) = version(&[("HERDR_PLUGIN_ROOT", &root)]);
    assert_eq!(code, 0, "{}", shown);
    assert!(
        shown.contains("manifest has no version key at"),
        "{}",
        shown
    );
}

#[test]
fn every_manifest_failure_still_names_the_file_it_looked_at() {
    // A diagnosis without a path leaves the reader guessing which root was resolved, and
    // the root is derived rather than fixed.
    let dir = TempDir::new();
    let root = dir.path().to_str().unwrap().to_string();
    for body in [None, Some("not toml [[["), Some("id = \"x\"")] {
        match body {
            Some(text) => std::fs::write(dir.join("herdr-plugin.toml"), text).unwrap(),
            None => {
                let _ = std::fs::remove_file(dir.join("herdr-plugin.toml"));
            }
        }
        let (shown, _) = version(&[("HERDR_PLUGIN_ROOT", &root)]);
        assert!(
            shown.contains(&dir.join("herdr-plugin.toml").display().to_string()),
            "{:?} -> {}",
            body,
            shown
        );
    }
}

#[test]
fn no_manifest_failure_is_ever_fatal() {
    // The whole appeal of this command is that it cannot fail. Reading a file at run time
    // was the objection to adding the manifest line, and this is the answer to it.
    let dir = TempDir::new();
    let root = dir.path().to_str().unwrap().to_string();
    for body in [
        None,
        Some("not toml [[["),
        Some("id = \"x\""),
        Some("version = 3"),
    ] {
        match body {
            Some(text) => std::fs::write(dir.join("herdr-plugin.toml"), text).unwrap(),
            None => {
                let _ = std::fs::remove_file(dir.join("herdr-plugin.toml"));
            }
        }
        let (shown, code) = version(&[("HERDR_PLUGIN_ROOT", &root)]);
        assert_eq!(code, 0, "{:?} -> {}", body, shown);
        assert!(shown.contains(env!("CARGO_PKG_VERSION")), "{}", shown);
    }
}

#[test]
fn it_reaches_no_socket_and_needs_no_server() {
    // "What is this?" must be answerable when everything else is broken, so it is
    // handled before anything is resolved. A live socket is offered and must go untouched.
    let stub = Stub::start(Script::default());
    let (shown, code) = version(&[("HERDR_SOCKET_PATH", stub.socket().to_str().unwrap())]);
    assert_eq!(code, 0, "{}", shown);
    assert!(
        stub.requests().is_empty(),
        "--version sent {:?}",
        stub.methods()
    );
}

#[test]
fn the_short_form_matches_the_long_one() {
    let (long, _) = version(&[]);
    let mut command = Command::new(env!("CARGO_BIN_EXE_agent-layout"));
    let out = command
        .arg("-V")
        .env_clear()
        .env("PATH", LAUNCHD_PATH)
        .output()
        .unwrap();
    assert_eq!(String::from_utf8_lossy(&out.stdout), long);
}

#[test]
fn the_flag_is_refused_twice_like_any_other() {
    let stub = Stub::start(Script::default());
    let run = run(&stub, &["--version", "--version"], None);
    assert_eq!(run.status, 1);
    assert!(run.says("given more than once"), "{}", run.stderr);
}

#[test]
fn every_path_this_plugin_compiles_from_is_one_the_shim_watches() {
    // The property that makes staleness coherent, checked across the two files in this
    // repository that answer the same question about the same tree.
    //
    // 🔻 **It used to read build.rs, and build.rs no longer has a list.** The stamp is
    // `herdr-plugin-kit-build::stamp()` now, and the kit's own suite holds up the half
    // that used to be checked here: one `BUILD_INPUTS` feeds both the paths cargo watches
    // and the pathspec `git status` is asked about, and it names `rust-toolchain` and
    // `rust-toolchain.toml` separately because a git pathspec matches whole components.
    //
    // 🔑 What this repository can still check, and what the kit cannot, is the other
    // agreement: `bin/common`'s `COMPILER_INPUTS` decides whether the launcher rebuilds a
    // stale binary, and it has to cover every path *this* plugin's compiler actually
    // reads. A path missing from it is a binary that stays stale after an edit with
    // nothing saying so, which is the failure the whole mechanism exists to catch.
    let common =
        std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/bin/common")).unwrap();
    let watched = common
        .lines()
        .find_map(|line| line.strip_prefix("COMPILER_INPUTS='"))
        .and_then(|rest| rest.strip_suffix('\''))
        .expect("bin/common must name the compiler inputs in one assignment");

    for input in ["src", "build.rs", "Cargo.toml", "Cargo.lock"] {
        assert!(
            watched.split_whitespace().any(|path| path == input),
            "{} is compiled into this binary and bin/common does not watch it: {}",
            input,
            watched
        );
        assert!(
            std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR")))
                .join(input)
                .exists(),
            "{} is asserted as a compiler input and is not in this tree",
            input
        );
    }
}

#[test]
fn the_build_script_delegates_the_whole_stamp_and_keeps_no_logic_of_its_own() {
    // Herdr reports build failures and installs no toolchains, so failing a build for a
    // diagnostic string would be a bad trade. The degradation that guarantees it — a
    // missing git, a checkout that is not a repository, a status check that cannot run —
    // is the kit's, and the kit tests every one of those against a real fixture repository.
    //
    // 🔑 What this pins is that there is nothing left here to go wrong. A build script
    // that delegates and then does something else is a second place a panic can live, and
    // this repository has no test that could catch one.
    //
    // The observable end of it is covered separately and for real:
    // `the_commit_is_reported_and_is_not_empty` runs the built binary and accepts a short
    // hash or the word `unknown`, which is the degradation arriving rather than being
    // asserted about.
    let build = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/build.rs")).unwrap();
    let code: Vec<&str> = build
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with("//"))
        .collect();
    assert_eq!(
        code,
        vec!["fn main() {", "herdr_plugin_kit_build::stamp();", "}"],
        "the stamp is the kit's, and anything beside it here is untested logic"
    );
}
