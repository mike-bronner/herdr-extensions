import { div, svg, image, PathBuilder } from "gpui-kit";
import { Avatar, AvatarFallback, AvatarImage, HoverCard, h_flex, v_flex } from "gpui-base";
import { HALO, PALETTE, markFill, markInk, remembered } from "./model.js";
import { checkGroups } from "./pulls.js";
import { plain, tail } from "./clones.js";

export { HALO };
const CLEAR = "#00000000";
export const RING = 2.5;
const RING_GAP = 1;
const CREDIT = ["#8250df", "#a371f7"];
const ARC_STEP = 3;
const EMOJI = /^\p{Extended_Pictographic}\uFE0F?/u;

export const STATUS = { blocked: "Needs you", working: "Working", done: "Done", idle: "Idle" };
export const HEADING = { ...STATUS, review: "To review", waiting: "Waiting on others", handoff: "Handed off" };

const translucent = color => /^#[0-9a-f]{8}$/i.test(color ?? "") && !/ff$/i.test(color);
export const grounded = t => translucent(t.background) ? { ...t, background: t.surface } : t;
export const cardGround = (t, card) => card.active ? t.raised_current ?? t.popover : t.raised;
export const CURRENT = "current";
export const veil = t => /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(t.surface ?? "") ? `${t.surface.slice(0, 7)}f2` : t.popover;

const BLACK = ["#000000", "#ffffff"];
const BRAND = new Map(Object.entries({
  anthropic: ["#141413", "#faf9f5"], claude: ["#d97757", "#d97757"], copilot: BLACK, cursor: BLACK, grok: BLACK,
  kimi: BLACK, kiro: ["#9046ff", "#9d5cff"], openai: BLACK, opencode: BLACK,
}).map(([name, colors]) => [`mods/usage/${name}.svg`, colors]));

const dark = remembered(color => {
  const [r, g, b] = (/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(color ?? "") ?? []).slice(1).map(c => parseInt(c, 16));
  return r !== undefined && 0.299 * r + 0.587 * g + 0.114 * b < 128;
});
export const brandColor = (t, logo) => BRAND.get(logo)?.[dark(grounded(t).background) ? 1 : 0] ?? t.foreground;

export const glyph = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();

export function halo(el, on, radius, t, focus, ring = HALO) {
  if (!on) return el;
  return el.m(-ring).border(ring).border_color(CLEAR).rounded(radius + ring).track_focus(focus).focus(s => s.border_color(t.halo ?? t.accent));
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
  const fill = markFill(t, color);
  return h_flex().size(size).flex_none().rounded(Math.round(size * 0.28)).bg(fill).items_center().justify_center()
    .text_size(Math.round(size * 0.55)).font_bold().text_color(markInk(fill)).child(letter);
}

const at = (size, radius, degrees) => {
  const turn = degrees * Math.PI / 180;
  return [size / 2 + radius * Math.sin(turn), size / 2 - radius * Math.cos(turn)].map(v => `${+(v / size * 100).toFixed(4)}%`);
};

export const arc = remembered((percent, size, radius) => {
  if (percent === null || percent <= 0) return null;
  const degrees = Math.min(percent, 100) * 3.6, whole = degrees >= 360;
  const steps = Math.ceil(degrees / ARC_STEP) - (whole ? 1 : 0);
  const line = Array.from({ length: steps }, (_, k) => Math.min((k + 1) * ARC_STEP, degrees))
    .reduce((path, d) => path.line_to(...at(size, radius, d)), PathBuilder.stroke(RING).move_to(...at(size, radius, 0)));
  return (whole ? line.close() : line).build();
});

const WINDOWS = { session: "5-hour session", week: "week", credits: "credits" };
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
    .accessibility_label(ringLabel(a))
    .children(rings.flatMap((r, i) => {
      const color = r.window === "credits" ? CREDIT[dark(grounded(t).background) ? 1 : 0] : r.color ?? t.dim, across = markSize(size, i + 1), path = arc(r.percent, mark, ringRadius(size, i));
      const track = div().absolute().top((mark - across) / 2).left((mark - across) / 2).size(across).rounded_full().border(RING).border_color(color + "33");
      return path && painter ? [track, painter.call(globalThis.window, path, color).absolute().top(0).left(0).size(mark)] : [track];
    }))
    .child(svg(a.logo).w(logo * a.ratio).h(logo).relative().top(-a.lift * logo).text_color(brandColor(t, a.logo)));
}

const REVIEW = { approved: "approved", changes: "requested changes", commented: "commented", waiting: "waiting for review" };
const TONES = {
  light: { approved: "#1a7f37", changes: "#cf222e", commented: "#0969da", waiting: "#b88700", addressed: "#59636e" },
  dark: { approved: "#3fb950", changes: "#f85149", commented: "#4493f8", waiting: "#d29922", addressed: "#9198a1" },
};
const BOARD_TONES = {
  light: { GRAY: "#59636e", BLUE: "#0969da", GREEN: "#1a7f37", YELLOW: "#9a6700", ORANGE: "#bc4c00", RED: "#cf222e", PINK: "#bf3989", PURPLE: "#8250df" },
  dark: { GRAY: "#9198a1", BLUE: "#4493f8", GREEN: "#3fb950", YELLOW: "#d29922", ORANGE: "#db6d28", RED: "#f85149", PINK: "#db61a2", PURPLE: "#ab7df8" },
};
const ISSUE_STATE = { open: ["open", "GREEN"], completed: ["closed as completed", "PURPLE"], not_planned: ["closed as not planned", "GRAY"], duplicate: ["closed as duplicate", "GRAY"] };
const FACE = 16, RING_BOX = 20, STATUS_RING = 2.5, PHOTO_GAP = 1, OVERLAP = 4, HAIRLINE = 1, STEP = RING_BOX - OVERLAP, TIGHTEST = 3;
const MARK = 13, DIGIT = 6.5, SIGN = 6.7, SPACE = 2.8, PILL_PAD = 5, COUNT = 16, COUNT_PAD = 6, ISSUE_PAD = 4, BADGE_ICON = 9, BADGE_GAP = 3;
const PHOTO = RING_BOX - 2 * (STATUS_RING + PHOTO_GAP);
const tones = t => TONES[dark(grounded(t).background) ? "dark" : "light"];
export const ringTone = (t, r) => tones(t)[r.addressed ? "addressed" : r.state];

export const prLabel = pr => `Pull request #${pr.number}, ${pr.draft ? "draft" : "ready for review"}`;
export const faceLabel = r => `${r.name}, ${REVIEW[r.state]}${r.addressed ? ", comments addressed" : ""}`;

export const initials = remembered(name => {
  const words = name.split(/[\s._-]+|(?<=\p{Ll})(?=\p{Lu})/u).filter(Boolean);
  return words.slice(0, 2).map(w => [...w][0].toUpperCase()).join("") || "?";
});

const faceFill = (t, name) => markFill(t, PALETTE[[...name].reduce((sum, c) => sum + c.codePointAt(0), 0) % PALETTE.length]);

const pillText = (pr, more) => more ? `${pr.number} +${more}` : String(pr.number);
const textWidth = text => [...text].reduce((sum, c) => sum + (c === " " ? SPACE : /\d/.test(c) ? DIGIT : SIGN), 0);
export const pillWidth = (pr, more = 0) => 2 * PILL_PAD + BADGE_ICON + BADGE_GAP + textWidth(pillText(pr, more));
export const issueWidth = issue => 2 * (ISSUE_PAD + HAIRLINE) + BADGE_ICON + BADGE_GAP + textWidth(String(issue.number));
export const MARK_WIDTH = MARK;

export function prPill(t, pr, id, more = 0, stacked = false) {
  const color = pr.draft ? t.dim : t.ansi2;
  return (stacked ? v_flex().gap(1) : h_flex().gap(BADGE_GAP)).id(id).flex_none().px(PILL_PAD).rounded(8).bg(color).items_center().text_size(10).font_semibold().text_color(t.background)
    .accessibility_label(prLabel(pr)).child(svg(`mods/glass-sidebar/${pr.draft ? "git-pull-request-draft" : "git-pull-request"}.svg`).size(BADGE_ICON).flex_none()).child(pillText(pr, more));
}

export const countPill = (t, n) => (String(n).length > 1 ? h_flex().px(COUNT_PAD) : h_flex().w(COUNT)).h(COUNT).flex_none().rounded_full().bg(t.dim).items_center().justify_center()
  .text_size(10).font_semibold().text_color(grounded(t).background).child(String(n));

const issueTone = (t, issue) => {
  const color = issue.status?.color ?? ISSUE_STATE[issue.state]?.[1];
  return color ? BOARD_TONES[dark(grounded(t).background) ? "dark" : "light"][color] ?? null : null;
};

export function issueBadge(t, issue, id) {
  const fill = issueTone(t, issue);
  return h_flex().id(id).relative().flex_none().gap(BADGE_GAP).px(ISSUE_PAD + HAIRLINE).rounded(8).when(Boolean(fill), el => el.bg(fill)).items_center().text_size(10).font_semibold().text_color(fill ? markInk(fill) : t.dim)
    .accessibility_label(issueLabel(issue)).child(svg("mods/glass-sidebar/circle-dot.svg").size(BADGE_ICON).flex_none()).child(String(issue.number))
    .child(div().id(`${id}-line`).absolute().top(0).left(0).size_full().rounded(8).border(HAIRLINE).border_color(fill ?? t.border));
}

function face(t, name, avatar, id, label, size) {
  const fill = faceFill(t, name);
  return Avatar.new().id(id).relative().size(size).flex_none().rounded_full().bg(fill)
    .text_size(7).font_bold().text_color(markInk(fill)).accessibility_label(label)
    .when(Boolean(avatar), el => el.image(AvatarImage.new(avatar).size_full().rounded_full()))
    .fallback(AvatarFallback.new().size_full().items_center().justify_center().child(initials(name)));
}

export const authorLabel = pr => pr.author ? `by ${pr.author}` : null;

export const authorFace = (t, pr, id) => pr.author ? h_flex().id(`${id}-tip`).w(RING_BOX).flex_none().justify_center().tooltip(authorTip(pr))
  .child(face(t, pr.author, pr.authorAvatar, id, authorLabel(pr), FACE).border_1().border_color(t.popover)) : null;

export function reviewerFace(t, r, id, overlap = 0) {
  return h_flex().id(`${id}-tip`).relative().size(RING_BOX).flex_none().items_center().justify_center().rounded_full().bg(t.popover).tooltip(faceTip(r))
    .when(overlap > 0, el => el.ml(-overlap).child(div().id(`${id}-gap`).absolute().top(0).left(-HAIRLINE).size(RING_BOX).rounded_full().bg(t.popover)))
    .child(face(t, r.name, r.avatar, id, faceLabel(r), PHOTO))
    .child(div().id(`${id}-ring`).absolute().top(0).left(0).size_full().rounded_full().border(STATUS_RING).border_color(ringTone(t, r)));
}

export const faceStep = (count, room) => count < 2 ? STEP : Math.min(STEP, Math.max(TIGHTEST, Math.floor((room - RING_BOX) / (count - 1))));
export const facesWidth = (count, step) => count ? RING_BOX + (count - 1) * step : 0;
export const facesFit = (count, room) => facesWidth(count, TIGHTEST) <= room;

export function reviewerFaces(t, pr, id, room = Infinity) {
  if (!pr.reviewers.length) return null;
  const overlap = RING_BOX - faceStep(pr.reviewers.length, room);
  return h_flex().id(`${id}-faces`).flex_none().items_center()
    .children(pr.reviewers.map((r, i) => reviewerFace(t, r, `${id}-face-${i}`, i > 0 ? overlap : 0)));
}

export const REASON = { needs: "an agent needs you", asked: "asks for your review", changes: "changes requested", ready: "ready to merge", review: "in review", draft: "draft" };

export const AWAY = "No pane open, opens in the browser";

export const WORKTREE = "No pane open, opens a worktree in a new space";
export const OPENING = "Opening a worktree";

export function awayMark(t, id, size) {
  return div().id(id).flex_none().accessibility_label(AWAY).tooltip(AWAY).child(svg("mods/glass-sidebar/external-link.svg").size(size).flex_none().text_color(t.muted));
}

export function openingMark(t, id, size) {
  return div().id(id).flex_none().accessibility_label(OPENING).tooltip(OPENING).child(svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(t.working).spin(900));
}

const CHECK = { passing: "checks passing", failing: "checks failing", running: "checks running", warning: "optional checks failing" };
export const checksWords = checks => CHECK[checks] ?? null;
export const checksMark = (t, checks, id, tip) => pullMark(t, checks, CHECK[checks], id, tip);

export const diffWords = pr => pr.additions === null || pr.deletions === null ? null : `${pr.additions} lines added, ${pr.deletions} removed`;
const many = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
export const threadWords = pr => pr.threads == null ? null : pr.threads ? many(pr.threads, "unresolved thread") : "no unresolved threads";
export const stacked = pr => Boolean(pr.base && pr.trunk) && pr.base !== pr.trunk;
export const stackWords = pr => stacked(pr) ? `stacked on ${pr.base}` : null;
export const CONFLICTS = "has conflicts";
const PULL_MARK = { passing: ["circle-check-solid", "ansi2"], failing: ["octagon-x-solid", "ansi1"], warning: ["triangle-alert-solid", "working"], running: ["clock-solid", t => tones(t).waiting], stacked: ["layers-solid", "dim"], conflicts: ["git-merge-conflict-solid", "blocked"], threads: ["message-square-warning-solid", "working"] };

export function pullMark(t, kind, words, id, tip = words) {
  const [icon, tone] = PULL_MARK[kind];
  return div().id(id).flex_none().accessibility_label(words).tooltip(tip).child(svg(`mods/glass-sidebar/${icon}.svg`).size(MARK).flex_none().text_color(typeof tone === "function" ? tone(t) : t[tone]));
}
export const behindWords = pr => pr.behind == null ? null : pr.behind ? `${many(pr.behind, "commit")} behind ${pr.base ?? "base"}` : `up to date with ${pr.base ?? "base"}`;
export const issueWords = pr => pr.issue ? [`closes issue #${pr.issue.number}`, issueStatus(pr.issue)].filter(Boolean).join(", ") : null;
export const assignedWords = pr => pr.assignees?.length ? `assigned to ${pr.assignees.join(", ")}` : null;

const SHOWN = 3, LINE = 120, NAME = 40, TIP_DELAY = 500, TITLE_FONT = "Glass Geist";
export const OPEN_TIP = "Click to open in the browser";
export const upper = text => text && `${text[0].toUpperCase()}${text.slice(1)}`;
const tip = lines => lines.filter(Boolean).map(line => plain(line, LINE)).join("\n");
const andMore = rest => `and ${rest} more`;
function listed(lead, names, { total = names.length, fit = plain, more = andMore } = {}) {
  const shown = names.slice(0, SHOWN), rest = total - shown.length, after = rest > 0 ? ` ${more(rest)}` : "";
  const width = Math.min(NAME, Math.floor((LINE - [...lead].length - [...after].length - 2 * (shown.length - 1)) / shown.length));
  return `${lead}${shown.map(name => fit(name, width)).join(", ")}${after}`;
}

export function checksTip(pr, shown) {
  if (shown === "passing") return "All checks passed";
  if (shown === "running") return "Checks still running";
  const { known, blocking, optional } = checkGroups(pr);
  return tip([shown === "warning" ? "Only optional checks failing" : "Checks failing",
    blocking.length ? listed(`${known ? "Blocking" : "Failing"}: `, blocking) : null,
    optional.length ? listed("Not blocking: ", optional) : null,
    !known && blocking.length ? "Not known yet which ones block" : null,
    pr.otherChecks === "running" ? "Other checks still running" : null]);
}

const parentIn = pr => pr.parent && pr.parent.branch === pr.base ? pr.parent : null;
export const stackTip = pr => tip([parentIn(pr) ? `Stacked on #${pr.parent.number}: ${plain(pr.parent.title, 80)}` : upper(stackWords(pr)), `Merges into ${pr.base}, not ${pr.trunk}`]);
const conflictWords = ({ total, exact }, base) => `${many(total, "file")} ${total === 1 ? "conflicts" : "conflict"}${exact ? "" : ` with the local copy of ${base}, which may be out of date`}`;
export const conflictsTip = (pr, merge = null) => tip([pr.base ? `Merge conflicts with ${pr.base}` : "Merge conflicts",
  merge ? conflictWords(merge, pr.base) : null, merge ? listed("", merge.files, { total: merge.total, fit: tail }) : null, "Resolve them before it can merge"]);
const startedIn = pr => pr.startedBy && pr.startedBy.people.reduce((sum, p) => sum + p.count, pr.startedBy.unknown) === pr.threads ? pr.startedBy : null;
const starter = (p, width) => { const count = ` (${p.count})`; return `${plain(p.name, Math.max(1, width - count.length))}${count}`; };
const morePeople = rest => `and ${rest} more ${rest === 1 ? "person" : "people"}`;
function startedWords({ people, unknown }) {
  return [people.length ? listed("Started by ", people, { fit: starter, more: morePeople }) : null,
    unknown ? `${many(unknown, "thread")} by an author not known` : null];
}
export const threadsTip = pr => tip([upper(threadWords(pr)).replace("thread", "review thread"), ...(startedIn(pr) ? startedWords(pr.startedBy) : [])]);
const repoIn = url => url.split("/").slice(3, 5).join("/");
const statusName = issue => issue.status ? plain(issue.status.name, NAME) : "";
export const issueStatus = issue => statusName(issue) || (ISSUE_STATE[issue.state]?.[0] ?? null);
const issueStatusLine = issue => statusName(issue) ? `${statusName(issue)} on ${plain(issue.status.board, NAME) || "a project board"}` : upper(issueStatus(issue));
export const issueTitle = issue => issue.title ? plain(issue.title, LINE) : "";
export const issueLabel = issue => [`Closes issue #${issue.number}`, issueTitle(issue), issueStatus(issue)].filter(Boolean).join(", ");
export const issueTip = issue => tip([`Closes issue #${issue.number} in ${repoIn(issue.url)}`, issueStatusLine(issue), OPEN_TIP]);

export function issueCard(t, issue, id, trigger, width) {
  const title = issueTitle(issue);
  return HoverCard.new(`${id}-card`).open_delay(TIP_DELAY).anchor("top_left").trigger(trigger)
    .content(v_flex().id(`${id}-tip`).max_w(width).px(8).py(4).rounded(6).bg(t.surface).border_1().border_color(t.border).shadow_md().text_size(12).text_color(t.foreground)
      .when(Boolean(title), el => el.child(div().id(`${id}-title`).font_family(TITLE_FONT).font_bold().child(title)))
      .children(issueTip(issue).split("\n").map(line => div().child(line))));
}

export function prTip(pr, extra = []) {
  return tip([upper(prLabel(pr)), pr.branch && pr.base ? `${pr.branch} into ${pr.base}` : pr.base ? `Into ${pr.base}` : null,
    pr.additions == null || pr.deletions == null ? null : `+${pr.additions} \u2212${pr.deletions} lines`, upper(behindWords(pr)),
    extra.length ? listed("Also ", extra.map(more => `#${more.number}`)) : null, pr.url ? OPEN_TIP : null]);
}

export const faceTip = r => tip([faceLabel(r)]);
export const authorTip = pr => tip([`Author: ${pr.author}`]);
export const STATUS_TIP = { blocked: "An agent needs you", working: "An agent is working", done: "An agent is done" };

export function tipped(id, label, words, el) {
  return div().id(id).flex_none().accessibility_label(label).tooltip(tip([words])).child(el);
}
