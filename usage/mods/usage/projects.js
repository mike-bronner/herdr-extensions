import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { isLight } from "./usage.js";
import { tones } from "./accounts.js";
import { summarize, OTHER } from "./history.js";

export const PALETTE = {
  light: ["#9a3412", "#dd5a1f", "#ee8f5e", "#1757ac", "#519ced", "#007a63"],
  dark: ["#f9b48f", "#e76624", "#a8431a", "#84b9f3", "#2370cd", "#5fd6bf"],
};
export const AGENTS = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode" };
const NOTE = "Cost is an estimate at API list prices. Tokens in include cached tokens.";

export const colorOf = (t, slot) => (slot === OTHER ? t.muted : PALETTE[isLight(t.chrome) ? "light" : "dark"][slot]);

export function usd(x) {
  const [whole, cents] = x.toFixed(2).split(".");
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}.${cents}`;
}

export function tokens(n) {
  if (n < 1000) return String(n);
  const [d, u] = n < 1e6 ? [1e3, "K"] : n < 1e9 ? [1e6, "M"] : [1e9, "B"];
  return `${(n / d).toFixed(1)}${u}`;
}

export function hours(seconds) {
  const m = Math.floor(seconds / 60);
  if (m < 1) return seconds > 0 ? "<1m" : "0m";
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export function modelName(agent, model) {
  const [, raw, tags] = model.match(/^(.*?)((?: \((?:fast|long)\))*)$/);
  const base = raw.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");
  const words = base.match(/^claude-([a-z]+)-(\d+(?:-\d+)*)$/);
  const older = base.match(/^claude-(\d+(?:-\d+)*)-([a-z]+)$/);
  const pretty = words ? `${cap(words[1])} ${words[2].replaceAll("-", ".")}` : older ? `${cap(older[2])} ${older[1].replaceAll("-", ".")}` : base;
  return `${pretty}${tags}${agent === "opencode" ? " · OpenCode" : ""}`;
}

const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
const projectName = (p) => (p.name === "~" ? "Home folder" : p.name === "" ? "No folder" : p.name);
const where = (machine, many) => (many ? `${machine ?? "This computer"}: ` : "");
const AGAIN = "The tab tries again in a minute.";
const KEPT = " Figures from the last read still show.";

const FAILED = {
  "no-python": () => "Python 3 is not installed, so the agents' history cannot be read. Install Python 3.7 or newer.",
  "old-python": () => "Python is older than 3.7, so the agents' history cannot be read. Install Python 3.7 or newer.",
  stuck: () => `The history scanner kept answering that another read is running, for more than 5 minutes. One read may be stuck, or other computers may be reading this machine one after another. ${AGAIN}`,
  "time-up": () => `The history scanner reached its time limit and stopped. The next read goes on from what it saved. ${AGAIN}`,
  "no-script": () => "The history scanner is missing from the mod's folder. Install the Usage mod again.",
  unreachable: () => `The history scanner could not run, or did not finish within 5 minutes. ${AGAIN}`,
  exit: (n) => `The history scanner stopped with error ${n.detail}. ${AGAIN} If it keeps failing, check python3 on this machine.`,
};
const UNKNOWN = () => "The history scanner gave an answer this mod cannot read. Install the Usage mod again.";

export function noticeText(n, many) {
  const at = where(n.machine, many);
  switch (n.kind) {
    case "connecting": return { tone: "quiet", text: `${at}Connecting…` };
    case "unavailable": return { tone: "alert", text: `${at}Herdr cannot reach this machine, so its projects are ${n.kept ? "from the last read" : "missing"}. Check that it is on, then reconnect it in Settings, Machines.` };
    case "scanning": return { tone: "quiet", text: `${at}${n.first ? "Reading the agents' history. The first read on a machine can take a minute." : "Looking for new history…"}`, busy: true };
    case "waiting": return { tone: "quiet", text: `${at}Not read yet. Reading starts in a moment.` };
    case "saved": return { tone: "quiet", text: `${at}Figures from the read at ${n.when}.` };
    case "failed": return { tone: "alert", text: `${at}${(FAILED[n.code] ?? UNKNOWN)(n)}${n.kept ? KEPT : ""}` };
    case "agent": {
      const agent = AGENTS[n.agent] ?? n.agent;
      const counted = n.status === "error" ? "is not counted" : "may be low";
      const db = n.path ? ` at ${n.path}` : "";
      if (n.code === "opencode-unreadable") return { tone: "warn", text: `${at}${agent}: its database${db} could not be read, so it ${counted}. Check that you can read it.` };
      if (n.code === "opencode-unknown-form") return { tone: "warn", text: `${at}${agent}: its database${db} has a form this mod does not know, so it ${counted}. Update the Usage mod.` };
      const which = n.path ? `, such as ${n.path}` : "";
      return { tone: "warn", text: `${at}${agent}: ${n.count} folders or files could not be read${which}, so it ${counted}. Check that you can read them.` };
    }
    case "pending": return { tone: "warn", text: `${at}The read ran out of time${n.files ? ` with ${n.files} files left` : ""}, so the figures are low. The next read continues at once.` };
    case "unpriced": return { tone: "warn", text: `${modelName(n.agent, n.model)} has no list price, so the totals leave out its use that has no recorded cost. Its tokens and time still count. Its price goes in prices.js.` };
    default: return { tone: "alert", text: `${at}${UNKNOWN()}` };
  }
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function spoken(p) {
  const cost = p.cost > 0 || !p.unpriced ? `${usd(p.cost)} estimated cost` : "no estimated cost";
  const n = p.models.filter((m) => m.unpriced).length;
  const left = p.unpriced ? `, leaving out part of ${plural(n, "model")} that ${n === 1 ? "has" : "have"} no list price` : "";
  return `${projectName(p)}: ${cost}${left}, ${hours(p.seconds)} working time, ${tokens(p.input)} tokens in including cached tokens, ${tokens(p.uncached)} of them not cached, ${tokens(p.output)} tokens out`;
}

export function costText(p) {
  if (p.unpriced && p.cost === 0) return "No price";
  return p.unpriced ? `${usd(p.cost)}+` : usd(p.cost);
}

function bar(t, id, p, top) {
  const priced = p.models.filter((m) => m.cost > 0);
  if (!priced.length || top <= 0) return null;
  const label = `Cost by model: ${priced.map((m) => `${modelName(m.agent, m.model)} ${usd(m.cost)}`).join(", ")}`;
  return h_flex().id(`${id}-bar`).h(14).w_full().role("image").accessibility_label(label)
    .children(priced.map((m, k) => div().id(`${id}-seg${k}`).flex_none().h_full().w(`${(m.cost / top) * 100}%`).when(k < priced.length - 1, (el) => el.pr(2))
      .child(div().size_full().rounded(3).bg(colorOf(t, m.slot)))));
}

function legend(t, id, p) {
  return h_flex().id(`${id}-models`).flex_wrap().gap_x(16).gap_y(4).text_size(11.5).text_color(t.muted).role("list").accessibility_label("Models")
    .children(p.models.map((m, k) => {
      const name = modelName(m.agent, m.model);
      const cost = !m.priced ? "no price" : m.unpriced ? `${usd(m.cost)}+` : usd(m.cost);
      const said = !m.priced ? "no list price" : m.unpriced ? `${usd(m.cost)} estimated, the rest has no list price` : `${usd(m.cost)} estimated`;
      const mark = div().flex_none().size(9).rounded(3);
      return h_flex().id(`${id}-model${k}`).gap(5).items_center().role("list_item").accessibility_label(`${name}, ${said}`)
        .child(m.priced ? mark.bg(colorOf(t, m.slot)) : mark.border(1).border_color(t.muted))
        .child(div().child(`${name} ${cost}`));
    }));
}

function card(t, p, i, top, narrow) {
  const id = `proj-${i}`;
  const name = div().id(`${id}-name`).min_w(0).truncate().text_size(13.5).font_semibold().text_color(t.foreground).child(projectName(p));
  const cost = div().id(`${id}-cost`).flex_none().text_right().text_size(13.5).font_semibold().text_color(t.foreground).child(costText(p));
  const figures = [
    div().id(`${id}-time`).flex_none().child(hours(p.seconds)),
    div().id(`${id}-in`).flex_none().child(`${tokens(p.input)} in`),
    div().id(`${id}-out`).flex_none().child(`${tokens(p.output)} out`),
  ];
  const head = narrow
    ? v_flex().id(`${id}-head`).gap(2)
      .child(h_flex().gap(12).items_center().child(name.flex_1()).child(cost))
      .child(h_flex().gap(12).text_size(12).text_color(t.muted).children(figures))
    : h_flex().id(`${id}-head`).gap(20).items_center().text_size(12.5).text_color(t.muted)
      .child(name.flex_1()).children(figures).child(cost.min_w(70));
  const drawn = bar(t, id, p, top);
  return v_flex().id(id).flex_none().px(14).py(9).gap(6).rounded(10).bg(t.foreground + "0a")
    .role("group").accessibility_label(spoken(p))
    .child(head)
    .when(Boolean(drawn), (el) => el.child(drawn))
    .child(legend(t, id, p));
}

export function noticeLine(t, id, n) {
  return h_flex().id(id).gap(6).items_center().text_size(11.5).text_color(tones(t)[n.tone]).role("status")
    .when(Boolean(n.busy), (el) => el.child(svg("mods/workspace-chrome/spinner.svg").flex_none().size(12).spin(900)))
    .child(div().min_w(0).child(n.text));
}

export const emptyText = (s, days) => (s.complete ? `No agent usage in the last ${days} days.` : `No agent usage found in the last ${days} days, but the figures are incomplete. The lines above say why.`);

export function projectsTab(t, { columns, list, range, now }) {
  const s = summarize(list, range.days, now);
  const many = list.length > 1;
  const rows = [
    h_flex().id("proj-top").flex_none().flex_wrap().gap(12).items_center().justify_between()
      .child(range.control())
      .child(div().id("proj-note").min_w(0).text_size(11.5).text_color(t.muted).child(NOTE)),
  ];
  if (s.notices.length) rows.push(v_flex().id("proj-notices").flex_none().gap(4).children(s.notices.map((n, k) => noticeLine(t, `proj-notice-${k}`, noticeText(n, many)))));
  if (s.read && !s.projects.length) rows.push(div().id("proj-empty").text_color(t.muted).child(emptyText(s, range.days)));
  if (s.projects.length) rows.push(v_flex().id("proj-cards").flex_none().gap(7).children(s.projects.map((p, i) => card(t, p, i, s.top, columns === 1))));
  return rows;
}
