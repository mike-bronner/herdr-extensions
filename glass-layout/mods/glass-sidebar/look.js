import { div, svg, image, PathBuilder } from "gpui-kit";
import { h_flex } from "gpui-base";
import { markFill } from "./model.js";

export const HALO = 4;
const CLEAR = "#00000000";
export const RING = 2.5;
const RING_GAP = 2.5;
const ARC_STEP = 3;
const EMOJI = /^\p{Extended_Pictographic}\uFE0F?/u;

export const STATUS = { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" };

const translucent = color => /^#[0-9a-f]{8}$/i.test(color ?? "") && !/ff$/i.test(color);
export const grounded = t => translucent(t.background) ? { ...t, background: t.surface } : t;
export const veil = t => /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(t.surface ?? "") ? `${t.surface.slice(0, 7)}f2` : t.popover;

const BLACK = ["#000000", "#ffffff"];
const BRAND = new Map(Object.entries({
  anthropic: ["#141413", "#faf9f5"], claude: ["#d97757", "#d97757"], copilot: BLACK, cursor: BLACK, grok: BLACK,
  kimi: BLACK, kiro: ["#9046ff", "#9d5cff"], openai: BLACK, opencode: BLACK,
}).map(([name, colors]) => [`mods/usage/${name}.svg`, colors]));

const dark = color => {
  const [r, g, b] = (/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color ?? "") ?? []).slice(1).map(c => parseInt(c, 16));
  return r !== undefined && 0.299 * r + 0.587 * g + 0.114 * b < 128;
};
export const brandColor = (t, logo) => BRAND.get(logo)?.[dark(grounded(t).background) ? 1 : 0] ?? t.foreground;

export const glyph = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export function halo(el, on, radius, t, focus) {
  if (!on) return el;
  return el.m(-HALO).border(HALO).border_color(CLEAR).rounded(radius + HALO).track_focus(focus).focus(s => s.border_color(t.halo ?? t.accent));
}

export function statusMark(t, status) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
  if (status === "blocked") return h_flex().size(14).flex_none().rounded(7).bg(t.blocked).items_center().justify_center()
    .text_size(10).font_bold().text_color(t.background).child("!");
  if (status === "done") return svg("mods/workspace-chrome/circle-check.svg").size(13).flex_none().text_color(t.done);
  return null;
}

export function programIcon(t, row, size) {
  const program = row.program;
  if (program?.icon) return program.tint ? svg(program.icon).size(size).flex_none().text_color(t.foreground) : image(program.icon).size(size).flex_none();
  return glyph(row.kind === "view" ? "file-text" : "terminal", size).text_color(t.muted);
}

export function projectMark(t, project, color, size) {
  const name = project.name ?? "";
  const letter = EMOJI.exec(name)?.[0] ?? ([...name][0]?.toUpperCase() ?? "?");
  return h_flex().size(size).flex_none().rounded(Math.round(size * 0.28)).bg(markFill(t, color)).items_center().justify_center()
    .text_size(Math.round(size * 0.55)).font_bold().text_color("#ffffff").child(letter);
}

const at = (size, radius, degrees) => {
  const turn = degrees * Math.PI / 180;
  return [size / 2 + radius * Math.sin(turn), size / 2 - radius * Math.cos(turn)].map(v => `${+(v / size * 100).toFixed(4)}%`);
};

export function arc(percent, size, radius) {
  if (percent === null || percent <= 0) return null;
  const degrees = Math.min(percent, 100) * 3.6, whole = degrees >= 360;
  const steps = Math.ceil(degrees / ARC_STEP) - (whole ? 1 : 0);
  const line = Array.from({ length: steps }, (_, k) => Math.min((k + 1) * ARC_STEP, degrees))
    .reduce((path, d) => path.line_to(...at(size, radius, d)), PathBuilder.stroke(RING).move_to(...at(size, radius, 0)));
  return (whole ? line.close() : line).build();
}

const WINDOWS = { session: "5-hour session", week: "week" };
const resets = reset => reset && (/^(reset|not started)$/.test(reset) ? reset : `resets ${reset}`);

export function ringLabel(a) {
  const rings = (a.rings ?? [a]).map(r => [[WINDOWS[r.window], r.percent === null ? null : `${Math.round(r.percent)}%`].filter(Boolean).join(" "), resets(r.reset)]);
  return [a.name, ...rings.flat()].filter(Boolean).join(", ");
}

export const ringRadius = (size, i) => size / 2 + i * (RING + RING_GAP) - RING / 2;
export const markSize = (size, count) => size + 2 * (count - 1) * (RING + RING_GAP);

export function usageRing(t, a, size, id) {
  const rings = a.rings ?? [a];
  const mark = markSize(size, rings.length);
  const painter = globalThis.window?.paint_path;
  const logo = (size - 3 * RING) / a.reach;
  return div().id(id).relative().size(mark).flex_none().flex().items_center().justify_center().opacity(a.stale ? 0.5 : 1)
    .tooltip(ringLabel(a)).accessibility_label(ringLabel(a))
    .children(rings.flatMap((r, i) => {
      const color = r.color ?? t.dim, across = markSize(size, i + 1), path = arc(r.percent, mark, ringRadius(size, i));
      const track = div().absolute().top((mark - across) / 2).left((mark - across) / 2).size(across).rounded_full().border(RING).border_color(color + "33");
      return path && painter ? [track, painter.call(globalThis.window, path, color).absolute().top(0).left(0).size(mark)] : [track];
    }))
    .child(svg(a.logo).w(logo * a.ratio).h(logo).relative().top(-a.lift * logo).text_color(brandColor(t, a.logo)));
}
