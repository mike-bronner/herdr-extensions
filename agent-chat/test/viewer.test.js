import { test } from "node:test";
import assert from "node:assert/strict";
import { FIT, LINE_PX, PAN_STEP, pan, placed, toggle, viewerHint, viewerKey, wheelStep, zoomable } from "../mods/agent-chat/viewer.js";

const box = { width: 400, height: 300 };
const plain = (value) => Object.fromEntries(Object.entries(value).map(([k, v]) => [k, v + 0]));

test("an image is zoomable only when it is wider or taller than the box it is fit into", () => {
  assert.equal(zoomable({ width: 401, height: 10 }, box), true);
  assert.equal(zoomable({ width: 10, height: 301 }, box), true);
  assert.equal(zoomable({ width: 400, height: 300 }, box), false, "an image at exactly the box size already shows at full size");
  assert.equal(zoomable({ width: 20, height: 10 }, box), false);
});

test("an unknown, broken or zero size and an unmeasured box offer no zoom", () => {
  const big = { width: 4000, height: 3000 };
  assert.equal(zoomable(null, box), false);
  assert.equal(zoomable(big, null), false);
  assert.equal(zoomable({ width: NaN, height: 3000 }, box), false);
  assert.equal(zoomable({ width: Infinity, height: 3000 }, box), false);
  assert.equal(zoomable(big, { width: 0, height: 300 }), false);
  assert.equal(zoomable(big, { width: 400, height: -1 }), false);
});

test("a toggle zooms a fit image to full size centered in the box, and the next toggle fits it again", () => {
  const size = { width: 2000, height: 1000 };
  const zoomed = toggle(FIT, size, box);
  assert.deepEqual(zoomed, { zoomed: true, x: 800, y: 350 });
  assert.deepEqual(toggle(zoomed, size, box), FIT);
});

test("a toggle on an image that already fits, or with no size, keeps the fit view", () => {
  assert.deepEqual(toggle(FIT, { width: 20, height: 10 }, box), FIT);
  assert.deepEqual(toggle(FIT, null, box), FIT);
  assert.deepEqual(toggle(FIT, { width: 2000, height: 1000 }, null), FIT);
});

test("a zoom on an image wider than the box but shorter than it scrolls only across", () => {
  const size = { width: 1000, height: 100 };
  const zoomed = toggle(FIT, size, box);
  assert.deepEqual(zoomed, { zoomed: true, x: 300, y: 0 });
  assert.deepEqual(pan(zoomed, 0, 500, size, box), zoomed);
});

test("panning moves the view and stops at each edge on both axes", () => {
  const size = { width: 2000, height: 1000 };
  const view = { zoomed: true, x: 100, y: 100 };
  assert.deepEqual(pan(view, 40, -40, size, box), { zoomed: true, x: 140, y: 60 });
  assert.deepEqual(pan(view, -500, -500, size, box), { zoomed: true, x: 0, y: 0 });
  assert.deepEqual(pan(view, 5000, 5000, size, box), { zoomed: true, x: 1600, y: 700 });
});

test("a zoomed image is drawn shifted by the view, and an axis shorter than the box is centered", () => {
  assert.deepEqual(placed({ zoomed: true, x: 140, y: 60 }, { width: 2000, height: 1000 }, box), { left: -140, top: -60 });
  assert.deepEqual(plain(placed({ zoomed: true, x: 0, y: 0 }, { width: 1000, height: 100 }, box)), { left: 0, top: 100 });
});

test("a view left past the edge by a smaller box is drawn at the edge", () => {
  assert.deepEqual(placed({ zoomed: true, x: 1800, y: 900 }, { width: 2000, height: 1000 }, box), { left: -1600, top: -700 });
});

test("a wheel step moves against the wheel delta, in script pixels at the app's zoom", () => {
  assert.deepEqual(plain(wheelStep({ delta: { x: 10, y: -30 } }, 1)), { x: -10, y: 30 });
  assert.deepEqual(plain(wheelStep({ delta: { x: -20, y: 40 } }, 2)), { x: 10, y: -20 });
});

test("a wheel step in lines moves a fixed distance per line", () => {
  assert.deepEqual(plain(wheelStep({ delta: { x: 0, y: 0 }, delta_lines: { x: 2, y: 1 } }, 1)), { x: -2 * LINE_PX, y: -LINE_PX });
  assert.deepEqual(plain(wheelStep({ delta: { x: 30, y: -60 }, delta_lines: { x: 0, y: 0 } }, 2)), { x: -15, y: 30 }, "zero lines fall back to the pixel delta");
  assert.deepEqual(plain(wheelStep({ delta: { x: 0, y: 0 }, delta_lines: { x: 0, y: -3 } }, 2)), { x: 0, y: 3 * LINE_PX });
});

test("a wheel step with a broken zoom counts as zoom 1, and a missing or broken delta does not move", () => {
  assert.deepEqual(plain(wheelStep({ delta: { x: 0, y: 10 } }, 0)), { x: 0, y: -10 });
  assert.deepEqual(plain(wheelStep({ delta: { x: 0, y: 10 } }, NaN)), { x: 0, y: -10 });
  assert.deepEqual(plain(wheelStep({}, 1)), { x: 0, y: 0 });
  assert.deepEqual(plain(wheelStep({ delta: { x: NaN, y: "5" } }, 1)), { x: 0, y: 0 });
  assert.deepEqual(plain(wheelStep(null, 1)), { x: 0, y: 0 });
});

test("Esc closes the view with or without modifiers", () => {
  assert.deepEqual(viewerKey({ key: "escape", modifiers: {} }), { close: true });
  assert.deepEqual(viewerKey({ key: "escape", modifiers: { shift: true } }), { close: true });
});

test("Z or Space toggles zoom, and the arrow keys move by one step", () => {
  assert.deepEqual(viewerKey({ key: "z", modifiers: {} }), { zoom: true });
  assert.deepEqual(viewerKey({ key: "space", modifiers: {} }), { zoom: true });
  assert.deepEqual(viewerKey({ key: "left", modifiers: {} }), { dx: -PAN_STEP, dy: 0 });
  assert.deepEqual(viewerKey({ key: "right", modifiers: {} }), { dx: PAN_STEP, dy: 0 });
  assert.deepEqual(viewerKey({ key: "up", modifiers: {} }), { dx: 0, dy: -PAN_STEP });
  assert.deepEqual(viewerKey({ key: "down", modifiers: {} }), { dx: 0, dy: PAN_STEP });
});

test("a modified key and any other key do nothing in the view", () => {
  for (const modifiers of [{ control: true }, { alt: true }, { platform: true }, { function: true }, { shift: true }]) {
    assert.equal(viewerKey({ key: "z", modifiers }), null);
    assert.equal(viewerKey({ key: "down", modifiers }), null);
  }
  for (const key of ["j", "enter", "g", "tab"]) assert.equal(viewerKey({ key, modifiers: {} }), null, key);
  assert.equal(viewerKey(null), null);
});

test("the hint names the zoom only when the image can zoom, and names the way back while zoomed", () => {
  const size = { width: 2000, height: 1000 };
  assert.equal(viewerHint(size, box, FIT), "Click or Z for full size · Esc closes");
  assert.equal(viewerHint(size, box, { zoomed: true, x: 0, y: 0 }), "Click or Z to fit · Scroll or arrows to move · Esc closes");
  assert.equal(viewerHint({ width: 20, height: 10 }, box, FIT), "Esc closes");
  assert.equal(viewerHint(size, null, FIT), "Esc closes");
});
