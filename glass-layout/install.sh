#!/bin/sh
set -eu

here=$(cd "$(dirname "$0")" && pwd)
repo=$(dirname "$here")
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
mods="glass-layout/mods/glass glass-layout/mods/side-panels glass-layout/mods/glass-sidebar glass-layout/mods/join-space browser-panel/mods/sheet-tabs-browser browser-panel/mods/browser usage/mods/usage copy-indicator/mods/copy-indicator notification-badge/mods/agent-alerts close-tab/mods/close-tab close-tab/mods/close-tab-menu"

for mod in $mods; do
  if [ ! -f "$repo/$mod/main.js" ]; then
    echo "Missing $repo/$mod. Run this from a full clone of herdr-extensions." >&2
    exit 1
  fi
  if [ -L "$home/mods/$(basename "$mod")" ]; then
    echo "$home/mods/$(basename "$mod") is a symlink. Remove it or point it elsewhere, then run this again. Nothing was installed." >&2
    exit 1
  fi
done

mkdir -p "$home/layouts" "$home/themes" "$home/mods"
cp "$here/layouts/glass.json" "$here/layouts/glass.svg" "$home/layouts/"
cp "$here/themes/glass-light.json" "$here/themes/glass-dark.json" "$home/themes/"
for mod in $mods; do
  mkdir -p "$home/mods/$(basename "$mod")"
  cp -R "$repo/$mod/." "$home/mods/$(basename "$mod")/"
  echo "Installed $(basename "$mod")"
done
echo "Not installed: branch-pr. Glass uses it, but it is not in this repo. The README says where to get it."
echo "Not changed: keys.json. To make Cmd-W open the close-tab dialog, add \"cmd-w\": \"mod.open:close-tab\" to its \"global\" section."

if ! command -v herdr-app >/dev/null 2>&1; then
  echo "herdr-app is not on PATH, so no mod was checked. Run herdr-app check on each mod above." >&2
  exit 1
fi
for mod in $mods; do
  HERDR_APP_HOME=$home herdr-app check "$home/mods/$(basename "$mod")"
done
