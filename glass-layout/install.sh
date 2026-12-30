#!/bin/sh
set -eu

here=$(cd "$(dirname "$0")" && pwd -P)
repo=$(dirname "$here")
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
mods="glass-layout/mods/glass glass-layout/mods/side-panels glass-layout/mods/glass-sidebar glass-layout/mods/join-space browser-panel/mods/sheet-tabs-browser browser-panel/mods/browser usage/mods/usage copy-indicator/mods/copy-indicator notification-badge/mods/agent-alerts close-tab/mods/close-tab close-tab/mods/close-tab-menu"
shipped=$here/layouts/glass.json
layout=$home/layouts/glass.json
record=$home/layouts/glass.json.shipped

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

for file in "$layout" "$record"; do
  if [ -L "$file" ]; then
    echo "$file is a symlink. Replace it with a file, then run this again. Nothing was installed." >&2
    exit 1
  fi
done

work=$(mktemp -d "${TMPDIR:-/tmp}/glass-install.XXXXXX")
trap 'rm -rf "$work"' EXIT
new=$shipped
plan=

if [ -f "$layout" ] && ! cmp -s "$layout" "$shipped" && ! { [ -f "$record" ] && cmp -s "$layout" "$record"; }; then
  if ! command -v jq >/dev/null 2>&1; then
    echo "$layout differs from the shipped layout, and jq is not on PATH, so the install cannot keep your settings. Install jq, then run this again. Nothing was installed." >&2
    exit 1
  fi
  if ! jq -e -s 'length == 1 and (.[0] | type) == "object"' "$layout" >/dev/null 2>&1; then
    echo "$layout is not valid JSON, so the install cannot keep your settings. Fix the file, or move it away to take the shipped layout, then run this again. Nothing was installed." >&2
    exit 1
  fi
  : > "$work/bases"
  if [ -f "$record" ] && jq -e -s 'length == 1' "$record" >/dev/null 2>&1; then
    jq -c . "$record" > "$work/bases"
  elif command -v git >/dev/null 2>&1 && [ "$(git -C "$repo" rev-parse --show-toplevel 2>/dev/null)" = "$repo" ]; then
    jq -c . "$shipped" > "$work/shipped"
    for commit in $(git -C "$repo" log --format=%H -- glass-layout/layouts/glass.json); do
      git -C "$repo" show "$commit:glass-layout/layouts/glass.json" > "$work/version" 2>/dev/null || continue
      if jq -e -s 'length == 1' "$work/version" >/dev/null 2>&1; then
        jq -c . "$work/version" >> "$work/bases"
      fi
    done
    if grep -qvxF -f "$work/shipped" "$work/bases"; then
      cat "$work/shipped" >> "$work/bases"
    else
      : > "$work/bases"
    fi
  fi
  plan=$work/plan
  jq -n --slurpfile ours "$layout" --slurpfile theirs "$shipped" --slurpfile bases "$work/bases" -f "$here/merge-layout.jq" > "$plan"
  if [ "$(jq '.conflicts | length' "$plan")" -gt 0 ]; then
    echo "$layout and the shipped layout both changed these in different ways, so the install cannot settle them:" >&2
    jq -r '.conflicts[] | "  " + .' "$plan" >&2
    echo "Make each one in your file match $shipped, or move your file away to take the shipped layout, then run this again. Nothing was installed." >&2
    exit 1
  fi
  if [ "$(jq '.same' "$plan")" = false ]; then
    jq '.result' "$plan" > "$work/glass.json"
    new=$work/glass.json
  fi
fi

mkdir -p "$home/layouts" "$home/themes" "$home/mods"
backup=
undo=
if [ -f "$layout" ] && ! cmp -s "$new" "$layout"; then
  backup=$(mktemp "$layout.pre-install-$(date +%Y%m%d-%H%M%S)-XXXX")
  cp -p "$layout" "$backup"
  if [ -f "$record" ]; then
    cp -p "$record" "$record.pre-install-${backup##*.pre-install-}"
    undo="copy $backup back to $layout, and $record.pre-install-${backup##*.pre-install-} back to $record"
  else
    undo="copy $backup back to $layout, and delete $record"
  fi
fi
staged=$(mktemp "$home/layouts/.glass.json.XXXXXX")
if [ -f "$layout" ]; then
  cp -p "$layout" "$staged"
  cat "$new" > "$staged"
else
  cp "$new" "$staged"
  chmod 644 "$staged"
fi
mv -f "$staged" "$layout"
if [ -n "$backup" ]; then
  echo "Installed the Glass layout. Your earlier layout is in $backup. To undo, $undo."
fi
if [ -n "$plan" ] && [ "$(jq '.kept | length' "$plan")" -gt 0 ]; then
  echo "Kept from your layout:"
  jq -r '.kept[] | "  " + .' "$plan"
fi
if [ -n "$plan" ] && [ "$(jq '.replaced | length' "$plan")" -gt 0 ]; then
  echo "No record shows which layout you installed before, so these follow the shipped layout. If you had changed or removed one of them, do it again:"
  jq -r '.replaced[] | "  " + .' "$plan"
fi
if [ -n "$plan" ] && [ "$(jq '.reordered | length' "$plan")" -gt 0 ]; then
  echo "These take the shipped order of their blocks, because your order could not be kept:"
  jq -r '.reordered[] | "  " + .' "$plan"
fi
cp "$shipped" "$record"
cp "$here/layouts/glass.svg" "$home/layouts/"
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
