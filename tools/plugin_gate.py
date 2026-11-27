#!/usr/bin/env python3
"""The conformance checks a plugin's CI and release runs, and the matrix both build.

    python3 tools/plugin_gate.py matrix

Python 3.9 is the floor, as it is for every other script here.
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "templates"))

from sync_bin import PLUGINS, SyncError  # noqa: E402

#: The six targets that ship, and the runner each is built on natively.
#: SCOPE.md §11.6. There is no ``ubuntu-latest-arm`` alias: arm64 runners carry
#: versioned labels only, so both Linux rows name a version.
#:
#: 🔑 Linux is **musl**, not gnu, and that is what project-finder 0.8.0 already
#: publishes. A gnu binary carries the runner's glibc floor, and a user on an
#: older distribution gets a download that passes its checksum and then refuses
#: to start. That failure is worse than the 404 this design is built around,
#: because the fetch succeeded.
TARGETS = (
    {"target": "aarch64-apple-darwin", "runner": "macos-latest", "platform": "macos-arm64"},
    {"target": "x86_64-apple-darwin", "runner": "macos-latest", "platform": "macos-x64"},
    {
        "target": "aarch64-unknown-linux-musl",
        "runner": "ubuntu-24.04-arm",
        "platform": "linux-arm64",
    },
    {"target": "x86_64-unknown-linux-musl", "runner": "ubuntu-24.04", "platform": "linux-x64"},
    {"target": "aarch64-pc-windows-msvc", "runner": "windows-11-arm", "platform": "windows-arm64"},
    {"target": "x86_64-pc-windows-msvc", "runner": "windows-latest", "platform": "windows-x64"},
)

# ---- THE ONE UNCONFIRMED WINDOWS ANSWER ----------------------------------

#: Does a Windows release asset's name carry ``.exe``?
#:
#: RECOMMENDED, NOT CONFIRMED. Nobody on this project has Windows hardware,
#: and nothing has ever produced or consumed a Windows asset. SCOPE.md §14.2
#: holds the question and now records the recommendation: a file without this
#: extension is not executable on Windows, and somebody downloading from the
#: releases page should get something that runs.
#:
#: 🔑 This is the **producing** half of the answer. The consuming half is
#: ``$AssetNameExtension`` in ``templates/bin/common.ps1``, and those two are
#: the only places in this repository that decide it. Reversing the
#: recommendation is one line here and one line there.
#: ``tools/test_plugin_gate.py`` fails if they ever disagree, because a
#: producer and a consumer disagreeing about this name is a 404 and a silent
#: compile on every Windows install.
#:
#: ⚠️ Being wrong here costs that 404, never a wrong binary: the checksum gate
#: in ``bin/build`` does not care what the file was called.
WINDOWS_ASSET_EXTENSION = ".exe"

#: Cargo's own fact, and a different one. Cargo always writes ``.exe`` on
#: Windows whatever the asset ends up being called, so reversing the
#: recommendation above must not touch this.
CARGO_EXE_SUFFIX = ".exe"


def is_windows(target: str) -> bool:
    return "windows" in target


#: How many characters of the commit a release asset's name carries.
#:
#: 🔑 The **producing** half of §9.6's asset convention. The consuming half is
#: ``asset_url`` in ``templates/bin/common``, which is what a shim asks GitHub
#: for at install time, and ``tools/test_plugin_gate.py`` runs both and
#: compares their answers.
COMMIT_CHARACTERS = 12


def asset_name(binary: str, target: str, commit: str) -> str:
    """The file a release publishes, and the file a shim asks for.

    🚨 A producer and a consumer disagreeing about this name is silent in both
    directions: GitHub answers 404, ``bin/build`` falls back to compiling, and
    the plugin still works. Nobody finds out.
    """
    row = next((row for row in TARGETS if row["target"] == target), None)
    if row is None:
        raise SyncError(
            f"{target!r} is not one of the six targets this kit publishes. "
            f"Run `plugin_gate.py targets` for the list."
        )
    suffix = WINDOWS_ASSET_EXTENSION if is_windows(target) else ""
    return f"{binary}-{row['platform']}-{commit[:COMMIT_CHARACTERS]}{suffix}"


ASSET_COMMIT = re.compile(
    rf"-([0-9a-f]{{{COMMIT_CHARACTERS}}})(?:{re.escape(WINDOWS_ASSET_EXTENSION)})?(?:\.sha256)?$"
)


def stale_assets(names: Iterable[str], keep: Iterable[str]) -> List[str]:
    keep = list(keep)
    if not keep:
        raise SyncError("no commit to keep was named, so every asset would be deleted")
    for commit in keep:
        if not re.fullmatch(rf"[0-9a-f]{{{COMMIT_CHARACTERS},}}", commit):
            raise SyncError(
                f"{commit!r} is not a commit of at least {COMMIT_CHARACTERS} hex characters"
            )
    kept = {commit[:COMMIT_CHARACTERS] for commit in keep}
    stale = []
    for name in names:
        found = ASSET_COMMIT.search(name)
        if found and found.group(1) not in kept:
            stale.append(name)
    return stale


def matrix() -> List[Dict[str, str]]:
    """The build matrix, as the rows a workflow's ``matrix.include`` takes.

    ``exe_suffix`` names what cargo wrote. ``asset_suffix`` names what the
    asset is called. They agree today and are separate on purpose.
    """
    rows = []
    for row in TARGETS:
        windows = is_windows(row["target"])
        rows.append(
            dict(
                row,
                exe_suffix=CARGO_EXE_SUFFIX if windows else "",
                asset_suffix=WINDOWS_ASSET_EXTENSION if windows else "",
            )
        )
    return rows


def cargo_metadata(target: Path) -> dict:
    finished = subprocess.run(
        ["cargo", "metadata", "--no-deps", "--format-version", "1"],
        cwd=str(target),
        capture_output=True,
        text=True,
    )
    if finished.returncode != 0:
        raise SyncError(f"cargo could not read this plugin's manifest:\n{finished.stderr.strip()}")
    return json.loads(finished.stdout)


def cargo_facts(target: Path) -> Tuple[str, str]:
    """Cargo's own answer for the version and the binary's name.

    ⚠️ Exactly one ``[[bin]]`` across the whole workspace, and zero or several
    fails closed. ``bin/common`` applies the same rule for the same reason:
    guessing between two binaries would fetch the asset for one and execute
    the other.
    """
    packages = cargo_metadata(target)["packages"]
    binaries = [
        (package["version"], entry["name"])
        for package in packages
        for entry in package["targets"]
        if "bin" in entry["kind"]
    ]
    if len(binaries) != 1:
        names = ", ".join(sorted(name for _, name in binaries)) or "none"
        raise SyncError(
            f"cargo reports {len(binaries)} [[bin]] targets ({names}); exactly "
            "one is required, because the shims fetch an asset named for one "
            "binary and execute another"
        )
    return binaries[0]


def head_commit(target: Path) -> str:
    """The commit a plugin checkout is sitting on.

    Fails closed like every other reader here: a name built from an unknown
    commit would be published and then never requested.
    """
    finished = subprocess.run(
        ["git", "rev-parse", "HEAD"],
        cwd=str(target),
        capture_output=True,
        text=True,
    )
    if finished.returncode != 0:
        raise SyncError(
            f"git could not read this plugin's HEAD:\n{finished.stderr.strip()}"
        )
    return finished.stdout.strip()


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    subcommands = parser.add_subparsers(dest="command", required=True)

    subcommands.add_parser("matrix", help="print the build matrix as one line of JSON")
    subcommands.add_parser("targets", help="print the six target triples, one per line")
    subcommands.add_parser("plugins", help="print the plugin folders as one line of JSON")

    stale = subcommands.add_parser(
        "stale-assets", help="print the asset names on stdin that no kept commit owns"
    )
    stale.add_argument("--keep", nargs="+", required=True, help="the commits whose assets stay")

    facts = subcommands.add_parser("binary-name", help="print the binary cargo builds")
    facts.add_argument("plugin", type=Path, help="a plugin checkout")

    asset = subcommands.add_parser("asset-name", help="print the asset a release publishes")
    asset.add_argument("plugin", type=Path, help="a plugin checkout")
    asset.add_argument("--target", required=True, help="one of the six target triples")
    asset.add_argument(
        "--commit",
        help="the commit being published, defaulting to the plugin's own HEAD",
    )

    arguments = parser.parse_args(argv)

    try:
        if arguments.command == "matrix":
            print(json.dumps(matrix(), separators=(",", ":")))
            return 0
        if arguments.command == "targets":
            print("\n".join(row["target"] for row in TARGETS))
            return 0
        if arguments.command == "plugins":
            print(json.dumps(list(PLUGINS), separators=(",", ":")))
            return 0
        if arguments.command == "stale-assets":
            names = [line.strip() for line in sys.stdin if line.strip()]
            for name in stale_assets(names, arguments.keep):
                print(name)
            return 0
        if arguments.command == "binary-name":
            print(cargo_facts(arguments.plugin)[1])
            return 0
        if arguments.command == "asset-name":
            commit = arguments.commit or head_commit(arguments.plugin)
            print(asset_name(cargo_facts(arguments.plugin)[1], arguments.target, commit))
            return 0
    except SyncError as error:
        print(f"plugin-gate: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
