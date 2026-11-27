# herdr-plugin-kit

Shared building blocks for this repository's Rust Herdr plugins. The kit is not
a plugin and installs nothing. `../SCOPE.md` is the full specification.

## Crates

- `herdr-plugin-kit`, the runtime crate:
  - `api::generated`: the Herdr wire types, one result type per response
    variant. Generated against Herdr `v0.9.0`, protocol 22.
  - `api::Request` and `api::client`: the request envelope and the socket
    transport. The transport has run only against scripted servers.
  - `env`: the reader for Herdr's launch contract.
  - `version`: the `--version` report.
  - `dialog`: styled popups. Feature `dialog`, off by default.
  - `report`: the delivery reason, and a pane when nothing was delivered.
    Feature `report`, off by default. It needs a `[[panes]]` entry in the
    plugin.
- `herdr-plugin-kit-build`: the build-script stamp, a build-dependency only.

## Using it

A plugin in this repository depends on the crates by path:

```toml
[dependencies]
herdr-plugin-kit = { path = "../crates/herdr-plugin-kit" }

[build-dependencies]
herdr-plugin-kit-build = { path = "../crates/herdr-plugin-kit-build" }
```

For `--version`, call the stamp from `build.rs`:

```rust
fn main() {
    herdr_plugin_kit_build::stamp();
}
```

Then print the report through the macro, which must expand in the plugin's
crate so it reads the plugin's version and commit:

```rust
use herdr_plugin_kit::env::Environment;

let environment = Environment::from_process();
print!("{}", herdr_plugin_kit::version_report!("watch", &environment));
```

The report never fails and never touches the socket.

## Requirements

- Rust 1.85 or newer, from dependencies that declare `edition = "2024"`.
- Rust 1.89 or newer with `dialog`, which locks a file with `File::lock`.
- The crate declares no `rust-version`, because users install published
  binaries.

## Windows

- CI compiles Windows. Nothing has run there.
- With `HERDR_SOCKET_PATH` unset on Windows, the client returns an error rather
  than guess a pipe name.

## Shell templates

`../templates/bin/` holds the shims every plugin's `bin/` is synced from,
byte-identical:

```sh
just sync-bin recent-spaces    # or: python3 templates/sync_bin.py recent-spaces
just check-bin                 # writes nothing, non-zero on drift in any plugin
```

- Each shim reads the binary name from `Cargo.toml` and the plugin name from
  the top-level `id` in `herdr-plugin.toml`.
- An empty `BUILD_FROM_SOURCE` file in a plugin folder makes that checkout
  compile instead of fetch. `sync-bin` adds it to the plugin's `.gitignore`,
  and `check-bin` fails without that entry.

## Regenerating the wire types

```sh
just sync-api v0.9.0    # or: python3 codegen/sync_api.py v0.9.0
```

- Needs `cargo-typify` 0.8.0, Python 3.9 or newer, and network access.
  Building the crate needs none of them.
- The pipeline stops, with a message, on a schema change it cannot translate
  safely.
- A human reviews the generated diff before it lands.

## Tests

Run from the repository root:

```sh
just test     # codegen, templates, harness, plugin gate, Rust suites
just check    # formatting, lints, docs and every suite
```

None of the suites needs a network.
