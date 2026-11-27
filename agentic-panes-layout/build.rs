//! Captures what this binary was built from, for `--version`.
//!
//! The reason it exists: a running binary was found two commits behind its source. The
//! manifest Herdr held was current, the compiled artifact was not, and two features
//! were registered without actually running. A crate version alone would not have
//! caught it, because under this repository's release convention the version only moves
//! on a release commit, so the stale binary and the current manifest both read 0.3.0.
//! **The commit is what tells them apart.**
//!
//! The whole of it now lives in `herdr-plugin-kit-build`, which is where the same
//! script stood in three plugins. It emits `HERDR_PLUGIN_COMMIT` and
//! `HERDR_PLUGIN_BUILT` into this crate's compilation, watches the paths the compiler
//! reads and the git files that move with `HEAD`, and degrades every lookup to a word
//! rather than failing a build for want of a diagnostic string.

fn main() {
    herdr_plugin_kit_build::stamp();
}
