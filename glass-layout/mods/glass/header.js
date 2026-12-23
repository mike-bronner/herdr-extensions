import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, run, theme, home, layout, terminals, shared } from "herdr";
import { deliver } from "./controls.js";
import { CHAT_MOD, HOSTED, chatOf } from "./chat.js";

const BUTTONS = [
  ["split-right", "Split right", "pane.split", { direction: "right" }],
  ["split-down", "Split down", "pane.split", { direction: "down" }],
  ["zoom", "Zoom", "pane.zoom", {}],
  ["close", "Close", "pane.close", {}],
];

export function paneFrame(node) {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children = node.children ?? [];
  if (node.type === "stack") {
    const visible = children.filter(child => !child.hidden);
    children = [visible.find(child => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

export function folder(cwd) {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

export function paneName(p) {
  const title = p.title && p.title !== p.terminal && !/^t\d+$/.test(p.title) ? p.title : null;
  return p.name || ((p.program?.agent || p.program?.shell) && p.program.name) || title || p.program?.name || p.mod || "terminal";
}

function programInk(theme, background) {
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const ink = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel => Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")).join("");
  const foreground = mix(1);
  return { ...theme, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12), accent: foreground, working: foreground, blocked: foreground, done: foreground };
}

function icon(program, color) {
  if (!program?.icon) return null;
  return program.tint ? svg(program.icon).size(14).flex_none().text_color(color) : image(program.icon).w(14).h(14).flex_none();
}

function mark(t, pane, status) {
  if (status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900);
  if (status === "done") return div().id(`gh-done-${pane}`).size(7).flex_none().rounded(4).bg(t.done).accessibility_label("Done");
  if (status === "blocked") return div().id(`gh-blocked-${pane}`).flex_none().px(6).h(18).flex().items_center().rounded(5)
    .bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).child("Needs you");
  return null;
}

function pressable(el, t) {
  return el
    .cursor_pointer()
    .hover(s => s.bg(t.hover).text_color(t.foreground))
    .active(s => s.bg(t.input).text_color(t.foreground))
    .role("button");
}

function button(t, pane, [name, label, command, args], zoomed) {
  const shape = name === "zoom" && zoomed ? "unzoom" : name;
  const tip = name === "zoom" && zoomed ? "Unzoom" : label;
  return pressable(div()
    .id(`gh-${name}-${pane}`)
    .flex_none()
    .p(3)
    .rounded(4)
    .text_color(t.dim), t)
    .accessibility_label(tip)
    .tooltip(tip)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      run(command, { ...args, pane });
    })
    .child(svg(`mods/pane/${shape}.svg`).size(14));
}

function control(t, pane, mod, c) {
  const name = c.label ?? c.tooltip;
  const pic = c.icon ? svg(c.icon).size(14).flex_none() : null;
  const el = h_flex()
    .id(`gh-x-${mod}:${c.id}-${pane}`)
    .flex_none()
    .h(20)
    .px((c.label ? 6 : 3) - (c.on ? 1 : 0))
    .gap(5)
    .items_center()
    .rounded(4)
    .text_size(11.5)
    .text_color(c.tone ? t[c.tone] : c.on ? t.foreground : t.dim)
    .accessibility_label(c.on === null ? name : `${name}, ${c.on ? "on" : "off"}`)
    .when(Boolean(c.tooltip), el => el.tooltip(c.tooltip))
    .when(c.on === true, el => el.bg(t.selected).border(1).border_color(t.dim).font_medium())
    .when(Boolean(pic), el => el.child(c.spin ? pic.spin(900) : pic))
    .when(Boolean(c.label), el => el.child(c.label));
  if (!c.action) return el;
  return pressable(el, t).on_click((_e, cx) => {
    cx.stop_propagation();
    deliver(mod, pane, c);
  });
}

export function paneHeader(pane, hovered, onHover, published = []) {
  const all = panes();
  const p = all.find(item => item.pane === pane);
  if (!p) return div();
  const background = p.program_background;
  const t = background ? programInk(theme(), background) : theme();
  const bottom = paneFrame(layout())?.header?.position === "bottom";
  const chat = p.mod === CHAT_MOD ? chatOf(p, terminals(), shared(HOSTED)) : null;
  const resting = Boolean(chat) && !hovered;
  const marked = hovered && published.some(({ controls }) => controls.some(c => c.tone && !c.action));
  const status = chat && marked ? null : mark(t, pane, chat ? chat.status : p.status);
  const shown = resting ? [] : published.map(({ mod, controls }) => ({ mod, controls: hovered ? controls : controls.filter(c => !c.action) })).filter(({ controls }) => controls.length);
  const pic = resting ? null : icon(p.program, p.focused ? t.foreground : t.dim);
  return h_flex()
    .id(`pane-head-${pane}`)
    .size_full()
    .px(14)
    .gap(8)
    .items_center()
    .when(!background, el => el.bg(t.surface))
    .when(bottom, el => el.border_t(1))
    .when(!bottom, el => el.border_b(1))
    .border_color(t.border)
    .text_size(12.5)
    .on_hover(onHover)
    .on_click(() => run("pane.focus", { pane }))
    .when(Boolean(pic), el => el.child(div().flex_none().opacity(p.focused || background ? 1 : 0.6).child(pic)))
    .child(div().id(`gh-name-${pane}`).min_w(0).truncate().max_w(260).font_medium().text_color(p.focused ? t.foreground : t.muted).child(chat ? chat.title : paneName(p)))
    .when(p.zoomed && !resting, el => el.child(h_flex().id(`gh-zoomed-${pane}`).flex_none().h(20).px(7).gap(5).items_center().rounded(6)
      .bg(t.accent + "24").text_size(11).font_medium().text_color(t.accent).cursor_pointer()
      .hover(s => s.bg(t.accent + "38")).role("button").accessibility_label("Show all panes").tooltip("Show all panes")
      .on_click((_e, cx) => { cx.stop_propagation(); run("pane.zoom", { pane }); })
      .child(svg("mods/pane/unzoom.svg").size(12))
      .child(`Zoomed · ${all.filter(o => o.tab === p.tab).length} panes`)))
    .child(div().id(`gh-folder-${pane}`).flex_1().min_w(0).truncate().text_color(t.dim).child(resting ? "" : p.branch ? `${folder(p.cwd)} · ${p.branch}` : folder(p.cwd)))
    .children(shown.map(({ mod, controls }) => h_flex().id(`gh-from-${mod}-${pane}`).flex_none().gap(2).items_center()
      .children(controls.map(c => control(t, pane, mod, c)))))
    .when(Boolean(status), el => el.child(status))
    .when(hovered, el => BUTTONS.reduce((row, spec) => row.child(button(t, pane, spec, p.zoomed)), el));
}
