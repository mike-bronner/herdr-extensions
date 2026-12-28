import {
  REFRESH_MS, keyOf, worst, limitLabel, notice, windowLabel, groupName, windowReset, resetText, accountKey, heat, isLight, usedBy,
  percent, codexCreditsText, creditsAmount, creditsDetail, creditsReset, CAPPED, accountName, ownLabel, since,
} from "./usage.js";
import { CLAUDE_LOGO, ANTHROPIC_LOGO, OPENAI_LOGO, OPENCODE_LOGO, CURSOR_LOGO, COPILOT_LOGO, GROK_LOGO, KIRO_LOGO, KIMI_LOGO } from "./logos.js";

export const ORDER = { claude: 0, codex: 1, opencode: 2, cursor: 3, copilot: 4, grok: 5, kiro: 6, kimi: 7 };

export const heatOf = (t, l) => heat(l.usedPercent, l.severity, isLight(t.chrome));
export const tones = (t) => ({ low: t.ansi2, medium: t.ansi3, high: t.blocked ?? t.ansi3, critical: t.ansi1, quiet: t.dim, warn: t.ansi3, alert: t.blocked ?? t.ansi1 });
export const figuresOf = (a) => (a.usage.ok ? a.usage : a.kept?.usage);
export const known = (a) => Object.hasOwn(ORDER, a.agent);
export const limitName = (a, figures, l, i) => {
  if (a.agent !== "codex") return limitLabel(l);
  const group = groupName(figures.limits, i);
  return group ? `${group} · ${windowLabel(l)}` : windowLabel(l);
};
export const limitReset = (a, l, now) => (a.agent === "codex" ? windowReset(l, now) : resetText(l, now));
const freshness = (a) => (a.usage.ok ? a.fetchedAt ?? 0 : a.kept?.at ?? -1);
const LOGOS = {
  codex: [OPENAI_LOGO, 1], opencode: [OPENCODE_LOGO, 0.8], cursor: [CURSOR_LOGO, 0.8775], copilot: [COPILOT_LOGO, 24 / 19],
  grok: [GROK_LOGO, 24 / 23.04], kiro: [KIRO_LOGO, 666 / 800], kimi: [KIMI_LOGO, 20.77 / 20],
};
export const logoOf = (a) => LOGOS[a.agent] ?? (a.usage.error === "api-key" ? [ANTHROPIC_LOGO, 24 / 16.48] : [CLAUDE_LOGO, 1]);

export function machineNotice(m, s, due = false, old = null) {
  if (m.name !== null && m.layout === "loading") return { tone: "quiet", text: "Connecting…" };
  if (m.name !== null && m.layout === "unavailable") return { tone: "alert", text: "Unreachable · Herdr cannot reach this machine" };
  if (s?.error) return { tone: "alert", text: s.error };
  if (!s?.at && (s?.busy || due)) return { tone: "quiet", text: "Checking…" };
  if (!s?.at && !s?.accounts?.length) return { tone: "quiet", text: "Not checked yet" };
  if (s?.at && !s.accounts.length) return { tone: "quiet", text: "No sign-ins found for any supported agent" };
  if (old) return { tone: "quiet", text: figuresFrom(old) };
  return null;
}

export const figuresFrom = (when) => `Figures from ${when}`;

export const OLD_CHECKS = 2;
const oldOf = (s, now) => (s?.at && now - s.at >= OLD_CHECKS * (s.wait ?? REFRESH_MS) ? since(s.at, now) : null);

export function gather(state, list, now, { due = () => false, aged = false } = {}) {
  const notices = [];
  const groups = new Map();
  for (const m of list) {
    const s = state[keyOf(m.name)];
    const id = m.name === null ? "usage-local" : `usage-m:${m.name.replace(/[%:]/g, encodeURIComponent)}`;
    const told = machineNotice(m, s, due(s), aged ? oldOf(s, now) : null);
    const dim = Boolean(told && told.tone === "alert") || (m.name !== null && m.layout !== "ready");
    const n = aged && dim && s?.at && s.accounts.length ? { ...told, text: `${told.text} · ${figuresFrom(since(s.at, now))}` } : told;
    const ctx = { now, next: s?.attempt != null ? s.attempt + (s.wait ?? REFRESH_MS) : null, stale: dim };
    const machine = m.name ?? "This computer";
    if (n) notices.push({ id, machine, n });
    (s?.accounts ?? []).forEach((a, i) => {
      const found = { a, id: `${id}:a${i}`, ctx, machine, key: keyOf(m.name) };
      const key = accountKey(a) ?? found.id;
      const g = groups.get(key);
      if (!g) groups.set(key, { id: found.id, best: found, copies: [found] });
      else {
        g.copies.push(found);
        if (freshness(a) > freshness(g.best.a)) g.best = found;
      }
    });
  }
  const accounts = [...groups.values()].map((g) => {
    const figures = figuresOf(g.best.a);
    const failed = g.copies.filter((c) => !c.a.usage.ok).map((c) => ({ machine: c.machine, n: notice(c.a, c.ctx.next, now), best: c === g.best }));
    return {
      id: g.id,
      a: g.best.a,
      ctx: g.best.ctx,
      machines: [...new Set(g.copies.map((c) => c.machine))].map((name) => ({ name, n: failed.find((f) => f.machine === name)?.n ?? null })),
      folders: g.copies.map((c) => ({ key: c.key, agent: c.a.agent, folder: c.a.folder })),
      others: failed.filter((f) => !f.best && f.n),
      apps: usedBy(g.copies.map((c) => c.a)),
      top: figures ? worst(figures.limits, now) : null,
    };
  });
  accounts.sort((x, y) => (ORDER[x.a.agent] ?? 8) - (ORDER[y.a.agent] ?? 8));
  return { notices, accounts, many: list.length > 1 };
}

export function creditsParts(a, c) {
  if (a.agent === "copilot") return { label: c.label, text: "unlimited" };
  if (a.agent === "codex") {
    const text = codexCreditsText(c);
    return text ? { label: "Credits", text } : null;
  }
  if (!c.enabled && !c.capped) return { label: "Credits", text: `off${c.disabledReason ? ` · ${c.disabledReason.replace(/_/g, " ")}` : ""}` };
  const reset = creditsReset(c);
  return { label: "Credits", percent: c.usedPercent, detail: creditsDetail(c) || null, note: c.capped ? [CAPPED, reset].filter(Boolean).join(" · ") : reset };
}

export function summary(e) {
  const { a, ctx } = e;
  const plan = a.plan ?? a.kept?.plan;
  const lines = [[accountName(a), plan, ownLabel(a, plan), e.machines.map((m) => m.name).join(", ")].filter(Boolean).join(" · ")];
  if (e.apps) lines.push(e.apps);
  if (!known(a)) return [...lines, `This mod cannot show ${a.agent} accounts yet`].join("\n");
  const figures = figuresOf(a);
  const n = notice(a, ctx.next, ctx.now);
  if (n) lines.push(n.text);
  for (const o of e.others) lines.push(`${o.machine}: ${o.n.text}`);
  if (figures) {
    figures.limits.forEach((l, i) => lines.push(`${limitName(a, figures, l, i)} ${percent(l.usedPercent)} · ${limitReset(a, l, ctx.now)}`));
    const c = figures.credits;
    if (c && a.agent === "copilot") lines.push(`${c.label} unlimited`);
    else if (c && a.agent === "codex") {
      const text = codexCreditsText(c);
      if (text) lines.push(`Credits ${text}`);
    } else if (c) {
      const parts = !c.enabled && !c.capped ? ["off"] : [percent(c.usedPercent), creditsAmount(c), c.capped ? CAPPED : null, creditsReset(c)];
      lines.push(`Credits ${parts.filter(Boolean).join(" · ")}`);
    }
  }
  return lines.join("\n");
}

export function creditsColor(t, c) {
  if (c.capped) return tones(t).critical;
  return c.severity && c.severity !== "normal" ? tones(t).high : t.ansi5;
}

export function tintOf(t, a, ctx) {
  const figures = figuresOf(a);
  const top = figures ? worst(figures.limits, ctx.now) : null;
  return top ? heatOf(t, top.limit) : figures ? heat(0, null, isLight(t.chrome)) : notice(a, ctx.next, ctx.now)?.tone === "alert" ? tones(t).alert : t.dim;
}
