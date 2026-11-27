#!/usr/bin/env python3
"""Tests for the conformance gate.

    python3 tools/test_plugin_gate.py

🚨 **Every failure this gate exists to catch is silent in production.** Under
download-by-default a plugin whose asset name is wrong by one character still
installs, still works, and simply compiles for sixty to ninety seconds on every
machine that was supposed to download a binary. So a gate that passes for the
wrong reason is worse than no gate: it certifies the thing it never checked.

Each test therefore drives the real readers — the plugin's own synced
``bin/common`` and the real ``cargo metadata`` — against a throwaway checkout,
and the fixture is the same one the shell templates are tested with. The
platform-name tests stub ``uname`` and ask the shim what it would fetch, rather
than comparing two lists this repository wrote.

⚠️ Nothing here runs PowerShell or a Windows runner. The Windows half is pinned
structurally: the producer's constant and the consumer's constant must agree.
Nobody on this project can check more than that.
"""

import json
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "templates"))
sys.path.insert(0, str(REPO_ROOT / "tools"))

from test_templates import LAUNCHD_PATH, Plugin, published_release  # noqa: E402

import plugin_gate  # noqa: E402

GATE = REPO_ROOT / "tools" / "plugin_gate.py"


def git(root, *arguments):
    # ⚠️ `tag.gpgSign` is set on the machine this was written on, which turns
    # `git tag <name>` into a signed tag and then fails asking for a message.
    # A fixture that inherits a developer's own git config is a fixture that
    # passes on one machine.
    return subprocess.run(
        ["git", "-C", str(root), "-c", "tag.gpgSign=false", *arguments],
        capture_output=True,
        text=True,
        check=True,
    )


class GateFixture(unittest.TestCase):
    """A throwaway plugin checkout, synced and committed."""

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.plugin = self.make()

    def make(self, **kwargs):
        index = len(list(Path(self.directory.name).glob("plugin*")))
        plugin = Plugin(Path(self.directory.name) / f"plugin-{index}", **kwargs)
        plugin.git_init()
        return plugin



class TheMatrixIsOneTable(unittest.TestCase):
    """Six targets, and the runner labels that actually exist."""

    def test_it_carries_the_six_targets_that_ship(self):
        # 🔑 Swept whole rather than spot-checked. An enumeration with no
        # fixture pinning each member degrades one member at a time, and a
        # missing row here is a platform that silently compiles forever.
        self.assertEqual(
            [
                "aarch64-apple-darwin",
                "x86_64-apple-darwin",
                "aarch64-unknown-linux-musl",
                "x86_64-unknown-linux-musl",
                "aarch64-pc-windows-msvc",
                "x86_64-pc-windows-msvc",
            ],
            [row["target"] for row in plugin_gate.matrix()],
        )

    def test_every_arm64_runner_carries_a_versioned_label(self):
        # 🪤 There is no `ubuntu-latest-arm` and no `windows-latest-arm`. A
        # job naming one never starts, and the release publishes five assets.
        arm = [row["runner"] for row in plugin_gate.matrix() if row["target"].startswith("aarch64")]
        self.assertEqual(
            ["macos-latest", "ubuntu-24.04-arm", "windows-11-arm"], sorted(set(arm))
        )
        for runner in arm:
            self.assertNotIn("latest-arm", runner)

    def test_linux_is_musl_so_the_binary_carries_no_glibc_floor(self):
        # A gnu build downloads, passes its checksum, and then refuses to start
        # on an older distribution. That is worse than the 404 this design is
        # built around, because the fetch succeeded.
        linux = [row["target"] for row in plugin_gate.matrix() if "linux" in row["target"]]
        self.assertEqual(2, len(linux))
        for target in linux:
            self.assertTrue(target.endswith("-musl"), target)

    def test_the_subcommand_prints_the_same_table_as_one_line(self):
        # The workflows read this through fromJSON, so a second line would be
        # a parse error at the point six runners are about to start.
        finished = subprocess.run(
            [sys.executable, str(GATE), "matrix"], capture_output=True, text=True, check=True
        )
        self.assertEqual(1, len(finished.stdout.splitlines()))
        self.assertEqual(plugin_gate.matrix(), json.loads(finished.stdout))


class TheFactsTheWorkflowsReadRatherThanCarry(unittest.TestCase):
    """Anything a workflow would otherwise have to repeat in YAML."""

    def test_the_triples_are_the_matrix_and_nothing_else(self):
        finished = subprocess.run(
            [sys.executable, str(GATE), "targets"], capture_output=True, text=True, check=True
        )
        self.assertEqual(
            [row["target"] for row in plugin_gate.matrix()], finished.stdout.split()
        )


class TheWindowsAssetNameIsDecidedInTwoPlacesThatAgree(unittest.TestCase):
    """The producer and the consumer of a name nobody has ever exchanged.

    ⚠️ Structural, and it cannot be anything else. Nobody on this project has
    Windows hardware, so the strongest available claim is that the workflow
    publishes the name the PowerShell shim asks for.
    """

    def _assignment(self):
        text = (REPO_ROOT / "templates" / "bin" / "common.ps1").read_text()
        found = re.search(r'^\s*\$AssetNameExtension\s*=\s*\'([^\']*)\'', text, re.M)
        self.assertIsNotNone(found, "common.ps1 no longer assigns $AssetNameExtension")
        return found.group(1)

    def test_the_producer_and_the_consumer_name_the_same_file(self):
        # 🚨 The whole failure in one line: the release publishes
        # `plugin-windows-x64-abc123.exe`, the shim asks for
        # `plugin-windows-x64-abc123`, GitHub answers 404, and every Windows
        # install compiles instead. Nothing in either place would say so.
        self.assertEqual(self._assignment(), plugin_gate.WINDOWS_ASSET_EXTENSION)

    def test_every_windows_row_carries_it_and_no_other_row_does(self):
        for row in plugin_gate.matrix():
            expected = plugin_gate.WINDOWS_ASSET_EXTENSION if "windows" in row["target"] else ""
            self.assertEqual(expected, row["asset_suffix"], row["target"])

    def test_cargos_own_suffix_is_a_separate_fact_from_the_asset_name(self):
        # 🔑 Cargo writes an .exe on Windows whatever the asset is called, so
        # reversing the recommendation must not silently change where the
        # workflow looks for the binary it just built.
        for row in plugin_gate.matrix():
            expected = ".exe" if "windows" in row["target"] else ""
            self.assertEqual(expected, row["exe_suffix"], row["target"])


class ThePlatformNamesAreTheOnesTheShimAsksFor(unittest.TestCase):
    """Driven through the real shim, not compared against a second list.

    🔑 This is the producer/consumer agreement for the four names that have
    actually shipped. ``bin/common``'s ``platform()`` is what a user's install
    runs; the matrix is what the release publishes. A test comparing two
    literals in this repository would pass while both were wrong together.
    """

    HOSTS = {
        ("Darwin", "arm64"): "macos-arm64",
        ("Darwin", "x86_64"): "macos-x64",
        ("Linux", "aarch64"): "linux-arm64",
        ("Linux", "x86_64"): "linux-x64",
    }

    def test_the_shim_answers_every_unix_name_the_matrix_publishes(self):
        published = {
            row["platform"] for row in plugin_gate.matrix() if "windows" not in row["target"]
        }
        self.assertEqual(4, len(published))
        answered = set()
        with tempfile.TemporaryDirectory() as directory:
            plugin = Plugin(Path(directory) / "plugin")
            for (system, machine), expected in self.HOSTS.items():
                plugin.stub("uname", f'#!/bin/sh\ncase "$1" in\n  -s) printf \'{system}\\n\' ;;\n'
                            f'  -m) printf \'{machine}\\n\' ;;\nesac\n')
                result = plugin.evaluate(
                    'printf %s "$(platform)"', PATH=f"{plugin.stubs}:{LAUNCHD_PATH}"
                )
                self.assertEqual(expected, result.stdout, f"{system} {machine}")
                answered.add(result.stdout)
        self.assertEqual(published, answered)


class TheReleaseNamesWhatTheShimAsksFor(GateFixture):
    """Both sides run, and their answers are compared.

    🚨 This is the failure the whole stage is built to prevent, and it is
    silent in both directions: the release publishes
    ``plugin-macos-arm64-abc123def456`` while the shim asks for something one
    character different, GitHub answers 404, and every install compiles. The
    plugin still works, so nothing surfaces.

    ⚠️ **Both sides are executed, never read.** The producing side is
    ``plugin_gate.py asset-name``, run the way the release workflow runs it,
    and the consuming side is the real shim. A test asserting that a file
    *contains* a string would pass against a line that never runs, and a test
    rebuilding the name itself would agree with itself.

    🔑 **The agreement is two-sided and stays that way**: Python on the
    producing side, shell on the consuming side, neither reading the other.
    """

    def published_name(self, target):
        return subprocess.run(
            [
                sys.executable,
                str(REPO_ROOT / "tools" / "plugin_gate.py"),
                "asset-name",
                str(self.plugin.root),
                "--target",
                target,
            ],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()

    def requested_name(self, system, machine):
        self.plugin.stub(
            "uname",
            f'#!/bin/sh\ncase "$1" in\n  -s) printf \'{system}\\n\' ;;\n'
            f'  -m) printf \'{machine}\\n\' ;;\nesac\n',
        )
        url = self.plugin.evaluate(
            'asset_url; printf %s "$ASSET_URL"',
            PATH=f"{self.plugin.stubs}:{LAUNCHD_PATH}",
        ).stdout
        self.assertTrue(url, "the shim refused to build a URL at all")
        return url.rsplit("/", 1)[1]

    def test_every_unix_platform_gets_the_file_its_shim_requests(self):
        hosts = {
            "macos-arm64": ("Darwin", "arm64"),
            "macos-x64": ("Darwin", "x86_64"),
            "linux-arm64": ("Linux", "aarch64"),
            "linux-x64": ("Linux", "x86_64"),
        }
        rows = [row for row in plugin_gate.matrix() if "windows" not in row["target"]]
        self.assertEqual(sorted(hosts), sorted(row["platform"] for row in rows))
        for row in rows:
            system, machine = hosts[row["platform"]]
            self.assertEqual(
                self.requested_name(system, machine),
                self.published_name(row["target"]),
                row["platform"],
            )

    def test_the_published_name_carries_the_commit_it_was_built_from(self):
        head = git(self.plugin.root, "rev-parse", "HEAD").stdout.strip()
        published = self.published_name("aarch64-apple-darwin")
        self.assertTrue(published.endswith(head[:12]), published)
        self.assertNotIn(head[:13], published)

    def test_the_shim_asks_the_release_the_workflow_publishes_to(self):
        self.requested_name("Darwin", "arm64")
        url = self.plugin.evaluate(
            'asset_url; printf %s "$ASSET_URL"', PATH=f"{self.plugin.stubs}:{LAUNCHD_PATH}"
        ).stdout
        self.assertTrue(url.startswith("https://github.com/"), url)
        self.assertIn(f"/releases/download/{published_release()}/", url)

    def test_a_windows_asset_carries_the_recommended_extension(self):
        # The one platform whose name nothing has ever exchanged. Structural on
        # the consuming side, but the producing side really runs here.
        row = next(row for row in plugin_gate.matrix() if row["platform"] == "windows-x64")
        published = self.published_name(row["target"])
        self.assertTrue(published.endswith(plugin_gate.WINDOWS_ASSET_EXTENSION), published)


class TheReleaseKeepsOnlyRecentCommits(unittest.TestCase):
    KEPT = "a" * 40
    GONE = "b" * 40

    def names(self, commit):
        return [
            f"watch-macos-arm64-{commit[:12]}",
            f"watch-macos-arm64-{commit[:12]}.sha256",
            f"watch-windows-x64-{commit[:12]}{plugin_gate.WINDOWS_ASSET_EXTENSION}",
            f"watch-windows-x64-{commit[:12]}{plugin_gate.WINDOWS_ASSET_EXTENSION}.sha256",
        ]

    def test_every_file_of_an_older_commit_is_stale_and_no_kept_file_is(self):
        names = self.names(self.KEPT) + self.names(self.GONE)
        self.assertEqual(self.names(self.GONE), plugin_gate.stale_assets(names, [self.KEPT]))

    def test_every_kept_commit_keeps_its_files_and_only_the_rest_are_stale(self):
        newer = "c" * 40
        names = self.names(self.GONE) + self.names(self.KEPT) + self.names(newer)
        self.assertEqual(
            self.names(self.GONE), plugin_gate.stale_assets(names, [newer, self.KEPT])
        )
        self.assertEqual(
            self.names(self.GONE) + self.names(self.KEPT),
            plugin_gate.stale_assets(names, [newer]),
        )

    def test_the_subcommand_takes_several_kept_commits(self):
        newer = "c" * 40
        names = self.names(self.GONE) + self.names(self.KEPT) + self.names(newer)
        finished = subprocess.run(
            [sys.executable, str(GATE), "stale-assets", "--keep", newer, self.KEPT],
            input="\n".join(names) + "\n",
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(self.names(self.GONE), finished.stdout.split())

    def test_a_name_that_carries_no_commit_is_left_alone(self):
        self.assertEqual([], plugin_gate.stale_assets(["notes.txt", "watch"], [self.KEPT]))

    def test_the_names_the_gate_publishes_are_the_names_it_prunes(self):
        published = [
            plugin_gate.asset_name("watch", row["target"], self.GONE)
            for row in plugin_gate.matrix()
        ]
        names = published + [name + ".sha256" for name in published]
        self.assertEqual(names, plugin_gate.stale_assets(names, [self.KEPT]))
        self.assertEqual([], plugin_gate.stale_assets(names, [self.GONE]))

    def test_no_kept_commit_refuses_rather_than_deleting_everything(self):
        with self.assertRaises(plugin_gate.SyncError):
            plugin_gate.stale_assets(self.names(self.GONE), [])

    def test_a_kept_commit_shorter_than_an_asset_name_carries_is_refused(self):
        with self.assertRaises(plugin_gate.SyncError):
            plugin_gate.stale_assets(self.names(self.GONE), [self.KEPT[:11]])

    def test_a_kept_commit_that_is_not_hex_is_refused(self):
        with self.assertRaises(plugin_gate.SyncError):
            plugin_gate.stale_assets(self.names(self.GONE), ["g" * 40])

    def test_the_subcommand_reads_names_on_stdin_and_prints_the_stale_ones(self):
        names = self.names(self.KEPT) + self.names(self.GONE)
        finished = subprocess.run(
            [sys.executable, str(GATE), "stale-assets", "--keep", self.KEPT],
            input="\n".join(names) + "\n",
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(self.names(self.GONE), finished.stdout.split())

    def test_the_subcommand_fails_when_it_refuses(self):
        finished = subprocess.run(
            [sys.executable, str(GATE), "stale-assets", "--keep", "short"],
            input="\n".join(self.names(self.GONE)) + "\n",
            capture_output=True,
            text=True,
        )
        self.assertEqual(1, finished.returncode)
        self.assertEqual("", finished.stdout)


class TheWorkflowBuildsEveryPlugin(unittest.TestCase):
    def test_the_plugins_subcommand_lists_every_plugin_sync_bin_keeps(self):
        finished = subprocess.run(
            [sys.executable, str(GATE), "plugins"], capture_output=True, text=True, check=True
        )
        self.assertEqual(1, len(finished.stdout.splitlines()))
        self.assertEqual(list(plugin_gate.PLUGINS), json.loads(finished.stdout))


class TheRetiredChecksAreRefused(unittest.TestCase):
    def test_the_version_and_pin_subcommands_no_longer_exist(self):
        for retired in ("versions", "kit-pins", "pin-block"):
            finished = subprocess.run(
                [sys.executable, str(GATE), retired, str(REPO_ROOT / "project-finder")],
                capture_output=True,
                text=True,
            )
            self.assertEqual(2, finished.returncode, retired)
            self.assertIn("invalid choice", finished.stderr, retired)


if __name__ == "__main__":
    unittest.main(verbosity=1)
