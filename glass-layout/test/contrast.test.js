import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));
const layout = read("layouts/glass.json");
const themes = Object.values(layout.theme).map((name) => [name, read(`themes/${name}.json`)]);

const parse = (hex) => {
  assert.match(hex, /^#[0-9a-f]{6}([0-9a-f]{2})?$/i, `${hex} is not #rrggbb or #rrggbbaa`);
  const n = (i) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return { rgb: [n(1), n(3), n(5)], alpha: hex.length === 9 ? n(7) : 1 };
};
const over = (hex, ground) => {
  const { rgb, alpha } = parse(hex);
  return rgb.map((c, i) => alpha * c + (1 - alpha) * ground[i]);
};
const luminance = (rgb) => {
  const [r, g, b] = rgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const find = (node, id) => node.id === id ? node : (node.children ?? []).map((c) => find(c, id)).find(Boolean);

const TEXT = ["foreground", "muted", "dim", "idle", "unknown", "accent", "working", "blocked", "done"];
const grounds = (c) => ({ "a content card": parse(c.surface).rgb, "a sidebar card on the glass": over(c.raised, parse(c.chrome).rgb), "the current sidebar card": parse(c.raised_current).rgb });
const rows = (c) => Object.fromEntries(Object.entries(grounds(c)).flatMap(([name, card]) => [
  [`a hovered row on ${name}`, over(c.hover, card)],
  [`a selected row on ${name}`, over(c.selected, card)],
]));

test("the layout names a light and a dark theme, and both ship in themes/", () => {
  assert.deepEqual(Object.keys(layout.theme).sort(), ["dark", "light"]);
  assert.equal(themes.length, 2);
});

for (const [name, theme] of themes) {
  const c = theme.colors;

  test(`${name}: the content grounds are opaque, so their text never depends on the desktop`, () => {
    for (const id of ["sheet", "main", "panel-card"]) {
      const key = find(layout, id).background ?? find(layout, "sheet").background;
      assert.equal(parse(c[key]).alpha, 1, `${id} paints ${key} = ${c[key]}`);
    }
    const pane = find(layout, "main").content.pane.background;
    assert.equal(parse(c[pane]).alpha, 1, `panes paint ${pane} = ${c[pane]}`);
  });

  test(`${name}: the current sidebar card's ground is opaque and lighter than the glass`, () => {
    assert.equal(parse(c.raised_current).alpha, 1, `raised_current = ${c.raised_current}`);
    assert.ok(luminance(parse(c.raised_current).rgb) > luminance(parse(c.chrome).rgb), `raised_current ${c.raised_current} is not lighter than chrome ${c.chrome}`);
  });

  for (const [ground, rgb] of Object.entries(grounds(c))) {
    test(`${name}: every text color passes 4.5:1 on ${ground}`, () => {
      for (const key of TEXT) {
        const r = ratio(parse(c[key]).rgb, rgb);
        assert.ok(r >= 4.5, `${key} ${c[key]} is ${r.toFixed(2)}:1`);
      }
    });
  }

  for (const [ground, rgb] of Object.entries(rows(c))) {
    test(`${name}: every text color passes 4.5:1 on ${ground}`, () => {
      for (const key of TEXT) {
        const r = ratio(parse(c[key]).rgb, rgb);
        assert.ok(r >= 4.5, `${key} ${c[key]} is ${r.toFixed(2)}:1`);
      }
    });
  }

  test(`${name}: every text color passes 4.5:1 on a hovered section heading on the glass`, () => {
    const rgb = over(c.hover, parse(c.chrome).rgb);
    for (const key of TEXT) {
      const r = ratio(parse(c[key]).rgb, rgb);
      assert.ok(r >= 4.5, `${key} ${c[key]} is ${r.toFixed(2)}:1`);
    }
  });

  test(`${name}: the keyboard focus ring passes 3:1 on every ground and every row, and accent_foreground passes 3:1 on accent`, () => {
    for (const [ground, rgb] of Object.entries({ ...grounds(c), ...rows(c) })) {
      for (const key of ["ring", "accent"]) {
        const r = ratio(parse(c[key]).rgb, rgb);
        assert.ok(r >= 3, `${key} ${c[key]} is ${r.toFixed(2)}:1 on ${ground}`);
      }
    }
    const r = ratio(parse(c.accent_foreground).rgb, parse(c.accent).rgb);
    assert.ok(r >= 3, `accent_foreground on accent is ${r.toFixed(2)}:1`);
  });

  test(`${name}: every color the pane frame names, and the halo the tab row and side panel buttons paint, is in the theme`, () => {
    const pane = find(layout, "main").content.pane;
    for (const key of [pane.background, pane.border.color, pane.focus.color, "halo"]) {
      assert.ok(Object.hasOwn(c, key), `${key} is missing`);
    }
  });

  test(`${name}: the frosted focus halo on a pane passes 3:1 on the content card`, { todo: "an accepted gap: Mike accepted the pane halo below 3:1 (vault decisions/2026-12-18-glass-subtle-pane-focus-halo.md)" }, () => {
    const card = parse(c.surface).rgb;
    const key = find(layout, "main").content.pane.focus.color;
    const r = ratio(over(c[key], card), card);
    assert.ok(r >= 3, `${key} ${c[key]} is ${r.toFixed(2)}:1`);
  });

  for (const [ground, rgb] of Object.entries({ "the bare glass": parse(c.chrome).rgb, "a sidebar card on the glass": over(c.raised, parse(c.chrome).rgb), "a hovered section heading on the glass": over(c.hover, parse(c.chrome).rgb) })) {
    test(`${name}: the sidebar's keyboard focus halo passes 3:1 on ${ground}`, { todo: "an accepted gap: Mike accepted the sidebar halo below 3:1 (vault decisions/2026-12-18-glass-subtle-pane-focus-halo.md)" }, () => {
      const r = ratio(over(c.halo, rgb), rgb);
      assert.ok(r >= 3, `halo ${c.halo} is ${r.toFixed(2)}:1`);
    });
  }

  test(`${name}: ink on filled colors passes 4.5:1`, () => {
    for (const [ink, fill] of [["accent_foreground", "accent"], ["solid_foreground", "solid"], ["surface", "blocked"]]) {
      const r = ratio(parse(c[ink]).rgb, parse(c[fill]).rgb);
      assert.ok(r >= 4.5, `${ink} on ${fill} is ${r.toFixed(2)}:1`);
    }
  });

  test(`${name}: a pull request's number passes 4.5:1 on its ready and its draft pill, each review badge passes 3:1 on the card, and a badge's mark passes 3:1 on it`, () => {
    for (const [pill, fill] of [["ready", theme.ansi[2]], ["draft", c.dim]]) {
      const r = ratio(parse(c.surface).rgb, parse(fill).rgb);
      assert.ok(r >= 4.5, `surface on the ${pill} pill ${fill} is ${r.toFixed(2)}:1`);
    }
    for (const [ground, rgb] of Object.entries(grounds(c))) {
      for (const i of [1, 2, 3, 4]) {
        const r = ratio(parse(theme.ansi[i]).rgb, rgb);
        assert.ok(r >= 3, `ansi${i} ${theme.ansi[i]} is ${r.toFixed(2)}:1 on ${ground}`);
      }
    }
    for (const i of [1, 2]) {
      const r = ratio(parse(c.surface).rgb, parse(theme.ansi[i]).rgb);
      assert.ok(r >= 3, `surface on ansi${i} is ${r.toFixed(2)}:1`);
    }
  });

  test(`${name}: terminal text passes 4.5:1 on the terminal background`, () => {
    for (const key of ["foreground", "terminal_foreground"]) {
      const ink = key === "foreground" ? theme.foreground : c[key];
      const r = ratio(parse(ink).rgb, parse(theme.background).rgb);
      assert.ok(r >= 4.5, `${key} ${ink} is ${r.toFixed(2)}:1`);
    }
  });
}
