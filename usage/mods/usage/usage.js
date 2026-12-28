export const REFRESH_MS = 15 * 60_000;
export const TICK_MS = 5_000;
export const PROBE_TIMEOUT_MS = 60_000;
export const LOCAL = "";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SYMBOLS = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CAD: "CA$", AUD: "A$" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LEVELS = ["idle", "low", "medium", "high", "critical"];
const DAY_S = 86400;
const OWNERS = { claude: { app: "Claude Code", vendor: "Anthropic" }, codex: { app: "Codex", vendor: "OpenAI" }, opencode: { app: "OpenCode", vendor: "OpenCode" }, cursor: { app: "cursor-agent", vendor: "Cursor" }, copilot: { app: "the Copilot CLI", vendor: "GitHub" }, grok: { app: "the Grok CLI", vendor: "xAI" }, kiro: { app: "the Kiro CLI", vendor: "Kiro" }, kimi: { app: "Kimi", vendor: "Kimi" } };
const NAMES = { claude: "Claude", codex: "ChatGPT", opencode: "OpenCode", cursor: "Cursor", copilot: "GitHub Copilot", grok: "Grok", kiro: "Kiro", kimi: "Kimi" };
const PLACEHOLDERS = { claude: "Claude", codex: "Codex", opencode: "OpenCode Go", cursor: "Cursor", copilot: "Copilot", grok: "Grok", kiro: "Kiro", kimi: "Kimi" };
const QUIET = new Set(["no-data", "api-key", "no-go-plan", "no-copilot", "bonus-credits"]);
const CYCLES = new Set(["monthly", "plan", "api", "premium_requests", "ai_credits", "monthly_credits"]);

const text = (v) => (typeof v === "string" ? v : null);
const number = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const keyOf = (name) => name ?? LOCAL;

export function hashOf(text) {
  let h = 0x811c9dc5;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

export function machineList(listed) {
  const rest = (listed ?? []).filter((m) => m && typeof m.name === "string" && m.name !== "");
  const local = (listed ?? []).find((m) => m?.name == null);
  return [{ name: null, layout: local?.layout ?? "ready" }, ...rest.map((m) => ({ name: m.name, layout: m.layout }))];
}

function stamp(v) {
  if (v === null || v === undefined) return { ok: true, value: null };
  const ms = typeof v === "string" ? Date.parse(v) : NaN;
  return Number.isFinite(ms) ? { ok: true, value: ms } : { ok: false };
}

function money(v) {
  if (v === null || v === undefined) return null;
  const minor = number(v?.amountMinor);
  const exponent = number(v?.exponent);
  const currency = text(v?.currency);
  if (minor === null || exponent === null || currency === null || exponent < 0 || exponent > 6) return undefined;
  return { amountMinor: minor, exponent, currency };
}

function limit(v) {
  const kind = text(v?.kind);
  const usedPercent = number(v?.usedPercent);
  const resets = stamp(v?.resetsAt);
  if (!kind || usedPercent === null || !resets.ok) return null;
  return { kind, model: text(v.model), usedPercent, resetsAt: resets.value, severity: text(v.severity) ?? "normal" };
}

function credits(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== "object" || typeof v.enabled !== "boolean") return undefined;
  const used = money(v.used);
  const cap = money(v.limit);
  const balance = money(v.balance);
  const resets = stamp(v.resetsAt);
  const capped = v.capped ?? false;
  if (used === undefined || cap === undefined || balance === undefined || !resets.ok || typeof capped !== "boolean") return undefined;
  return {
    enabled: v.enabled,
    capped,
    usedPercent: capped ? 100 : number(v.usedPercent) ?? 0,
    used,
    limit: cap,
    balance,
    autoReload: typeof v.autoReload === "boolean" ? v.autoReload : null,
    disabledReason: text(v.disabledReason),
    severity: text(v.severity),
    resetsAt: resets.value,
  };
}

const optional = (v, read) => (v === null ? null : read(v) ?? undefined);

function codexLimit(v) {
  const kind = text(v?.kind);
  const usedPercent = number(v?.usedPercent);
  const name = optional(v?.name, text);
  const windowSeconds = v?.windowSeconds === 0 ? null : optional(v?.windowSeconds, (s) => (number(s) > 0 ? s : null));
  const resets = stamp(v?.resetsAt);
  if ((kind !== "primary" && kind !== "secondary") || usedPercent === null || name === undefined || windowSeconds === undefined || !resets.ok) return null;
  return { kind, name, windowSeconds, usedPercent, resetsAt: resets.value, severity: "normal" };
}

function codexCredits(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== "object" || typeof v.hasCredits !== "boolean" || typeof v.unlimited !== "boolean") return undefined;
  const balance = v.balance === "" ? null : optional(v.balance, text);
  return balance === undefined ? undefined : { hasCredits: v.hasCredits, unlimited: v.unlimited, balance };
}

const windowOf = (kinds) => (v) => {
  const kind = text(v?.kind);
  const usedPercent = number(v?.usedPercent);
  const resets = stamp(v?.resetsAt);
  if (!kinds.includes(kind) || usedPercent === null || !resets.ok) return null;
  return { kind, model: null, usedPercent, resetsAt: resets.value, severity: "normal" };
};

function copilotCredits(v) {
  if (v === null || v === undefined) return null;
  return v?.unlimited === true && text(v.label) ? { label: v.label, unlimited: true } : undefined;
}

const UNREADABLE = { ok: false, error: "unreadable", message: "The probe's answer for this account could not be read." };
const NO_DATA = { ok: false, error: "no-data", message: "Codex reports no plan limits for this account." };

const READERS = {
  claude: { limit, credits, empty: null },
  codex: { limit: codexLimit, credits: codexCredits, empty: NO_DATA },
  opencode: { limit: windowOf(["rolling", "weekly", "monthly"]), credits: () => null, empty: { ok: false, error: "no-data", message: "OpenCode reports no Go usage windows for this key." } },
  copilot: { limit: windowOf(["premium_requests", "ai_credits"]), credits: copilotCredits, empty: null },
  kimi: { limit: windowOf(["rolling", "weekly", "monthly"]), credits: () => null, empty: { ok: false, error: "no-data", message: "Kimi reports no usage windows for this account." } },
  kiro: { limit: windowOf(["monthly_credits"]), credits: () => null, empty: { ok: false, error: "no-data", message: "Kiro reports no monthly credits for this account." } },
  grok: { limit: windowOf(["weekly", "monthly"]), credits: () => null, empty: { ok: false, error: "no-data", message: "Grok reports no plan usage for this account." } },
  cursor: { limit: windowOf(["plan", "api"]), credits: () => null, empty: { ok: false, error: "no-data", message: "Cursor reports no plan usage for this account." } },
};

function usage(v, read) {
  if (v?.ok === true) {
    if (!Array.isArray(v.limits)) return UNREADABLE;
    const limits = v.limits.map(read.limit);
    const extra = read.credits(v.credits);
    if (limits.includes(null) || extra === undefined) return UNREADABLE;
    if (!limits.length && read.empty) return read.empty;
    return { ok: true, limits, credits: extra };
  }
  if (v?.ok === false) {
    return {
      ok: false,
      error: text(v.error) ?? "unknown",
      message: text(v.message) ?? "The probe gave no reason.",
      retryAfter: number(v.retryAfter),
      expiredAt: number(v.expiredAt),
    };
  }
  return UNREADABLE;
}

export const sonnetOnly = (l) => l.kind === "weekly_scoped" && /^sonnet/i.test(l.model ?? "");
export const showsSonnet = (planType) => planType === null || planType === "max" || planType === "team";

function account(v) {
  const agent = text(v?.agent);
  if (!agent) return null;
  const folder = text(v.folder) ?? text(v.name) ?? "";
  const planType = text(v.planType)?.toLowerCase() ?? null;
  const u = usage(v.usage, READERS[agent] ?? READERS.claude);
  return {
    agent,
    folder,
    label: text(v.label) ?? text(v.email) ?? text(v.name) ?? agent,
    email: text(v.email),
    organization: text(v.organization),
    keyId: text(v.keyId),
    source: v.source === "pi" ? "pi" : null,
    plan: text(v.plan),
    planType,
    usage: agent === "claude" && u.ok && !showsSonnet(planType) ? { ...u, limits: u.limits.filter((l) => !sonnetOnly(l)) } : u,
  };
}

const iso = (v) => (typeof v === "number" && Number.isFinite(v) ? new Date(v).toISOString() : v);
const record = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const asSent = (u) => (record(u)
  ? { ...u, limits: Array.isArray(u.limits) ? u.limits.map((l) => (record(l) ? { ...l, resetsAt: iso(l.resetsAt) } : l)) : u.limits, credits: record(u.credits) ? { ...u.credits, resetsAt: iso(u.credits.resetsAt) } : u.credits }
  : u);
const when = (v) => (v === null || v === undefined ? null : number(v) ?? undefined);

export function savedAccount(v) {
  if (!record(v) || !record(v.usage) || typeof v.usage.ok !== "boolean") return null;
  const a = account({ ...v, usage: asSent(v.usage) });
  if (!a || a.usage.ok !== v.usage.ok || (!a.usage.ok && a.usage.error !== v.usage.error)) return null;
  const fetchedAt = when(v.fetchedAt);
  if (fetchedAt === undefined) return null;
  if (v.kept === null || v.kept === undefined) return { ...a, fetchedAt, kept: null };
  if (!record(v.kept)) return null;
  const kept = usage(asSent(v.kept.usage), READERS[a.agent] ?? READERS.claude);
  const at = when(v.kept.at);
  const plan = v.kept.plan === null || v.kept.plan === undefined ? null : text(v.kept.plan);
  if (!record(v.kept.usage) || v.kept.usage.ok !== true || !kept.ok || at === undefined || (v.kept.plan != null && plan === null)) return null;
  return { ...a, fetchedAt, kept: { usage: kept, at, plan } };
}

export function parseProbe(result) {
  if (!result || result.code !== 0) {
    const why = String(result?.stderr ?? "").trim().split("\n").pop().slice(0, 200);
    return { ok: false, error: `The probe exited with code ${result?.code ?? "?"}${why ? `: ${why}` : "."}` };
  }
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    return { ok: false, error: "The probe's answer was not readable." };
  }
  if (data?.version !== 1 || !Array.isArray(data.accounts)) return { ok: false, error: "The probe's answer was not in a form this mod knows." };
  const accounts = data.accounts.map(account).filter(Boolean);
  return { ok: true, host: text(data.machine?.host), accounts };
}

const same = (a, b) => a.agent === b.agent && a.folder === b.folder;

export function merge(previous, accounts, now) {
  return accounts.map((a) => {
    if (a.usage.ok) return { ...a, fetchedAt: now, kept: null };
    const p = a.usage.error === "api-key" ? null : (previous ?? []).find((q) => same(q, a));
    const kept = p ? (p.usage.ok ? { usage: p.usage, at: p.fetchedAt, plan: p.plan } : p.kept) : null;
    return { ...a, fetchedAt: null, kept: kept ?? null };
  });
}

export function waitMs(accounts) {
  const seconds = (accounts ?? []).map((a) => (a.usage.ok ? null : a.usage.retryAfter)).filter((s) => s !== null && s > 0);
  return Math.max(REFRESH_MS, ...seconds.map((s) => s * 1000));
}

export const isDue = (state, now) => !state?.busy && (state?.attempt == null || now - state.attempt >= (state.wait ?? REFRESH_MS));

const HEAT = {
  dark: [[0, "#4ade80"], [50, "#facc15"], [75, "#fb923c"], [90, "#ef4444"], [100, "#be123c"]],
  light: [[0, "#16a34a"], [50, "#ca8a04"], [75, "#ea580c"], [90, "#dc2626"], [100, "#9f1239"]],
};

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function heatPercent(percent, severity) {
  const p = Number.isFinite(percent) ? Math.min(Math.max(percent, 0), 100) : 0;
  if (severity == null || severity === "normal") return p;
  return Math.max(p, severity === "warning" ? 75 : 90);
}

export function heat(percent, severity, light = false) {
  const p = heatPercent(percent, severity);
  const stops = HEAT[light ? "light" : "dark"];
  const i = Math.max(1, stops.findIndex(([at]) => at >= p));
  const [[a, from], [b, to]] = [stops[i - 1], stops[i]];
  const k = (p - a) / (b - a);
  const [x, y] = [rgb(from), rgb(to)];
  return `#${x.map((c, j) => Math.round(c + (y[j] - c) * k).toString(16).padStart(2, "0")).join("")}`;
}

export function isLight(color) {
  if (typeof color !== "string" || !/^#[0-9a-f]{6}/i.test(color)) return false;
  const [r, g, b] = rgb(color).map((c) => c / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5;
}

const translucent = (color) => /^#[0-9a-f]{8}$/i.test(color ?? "") && !/ff$/i.test(color);

export function grounded(theme) {
  return translucent(theme.background) ? { ...theme, background: theme.surface } : theme;
}

export function level(percent, severity) {
  const byPercent = percent < 50 ? "low" : percent < 75 ? "medium" : percent < 90 ? "high" : "critical";
  if (severity == null || severity === "normal") return byPercent;
  if (severity === "warning") return LEVELS.indexOf(byPercent) > LEVELS.indexOf("high") ? byPercent : "high";
  return "critical";
}

export function worst(limits, now) {
  const open = (limits ?? []).filter((l) => l.resetsAt === null || l.resetsAt > now);
  if (!open.length) return null;
  return open.reduce((top, l) => {
    const lv = level(l.usedPercent, l.severity);
    return !top || LEVELS.indexOf(lv) > LEVELS.indexOf(top.level) || (lv === top.level && l.usedPercent > top.limit.usedPercent) ? { limit: l, level: lv } : top;
  }, null);
}

export function sessionAndWeek(limits, now) {
  const open = (limits ?? []).filter((l) => l.resetsAt === null || l.resetsAt > now);
  const find = (kinds, seconds) => open.find((l) => kinds.includes(l.kind) || (l.name === null && l.windowSeconds === seconds)) ?? null;
  return { session: find(["session", "rolling"], 5 * 3600), week: find(["weekly_all", "weekly"], 7 * DAY_S) };
}

export function limitLabel(l) {
  if (l.kind === "session" || l.kind === "rolling") return "5-hour";
  if (l.kind === "weekly") return "Weekly";
  if (l.kind === "monthly") return "Monthly";
  if (l.kind === "plan") return "Plan";
  if (l.kind === "api") return "API";
  if (l.kind === "premium_requests") return "Premium";
  if (l.kind === "ai_credits" || l.kind === "monthly_credits") return "Credits";
  if (l.kind === "weekly_all") return "Weekly";
  if (l.kind === "weekly_scoped") return l.model ?? "Weekly scoped";
  return l.model ?? l.kind.replace(/_/g, " ");
}

export const percent = (p) => `${Math.round(p)}%`;

export function countdown(at, now) {
  if (at - now <= 0) return "now";
  const minutes = Math.floor(Math.round((at - now) / 1000) / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days >= 1) return `${days}d ${hours % 24}h`;
  if (hours >= 1) return `${hours}h ${minutes % 60}m`;
  return `${Math.max(minutes, 1)}m`;
}

export function clock(at) {
  const d = new Date(at);
  const h = d.getHours() % 12 || 12;
  const m = d.getMinutes();
  return `${h}${m ? `:${String(m).padStart(2, "0")}` : ""}${d.getHours() < 12 ? "am" : "pm"}`;
}

export const weekday = (at) => DAYS[new Date(at).getDay()];
export const dayClock = (at) => `${DAYS[new Date(at).getDay()]} ${clock(at)}`;

export function resetText(l, now) {
  if (l.resetsAt === null) return "not started";
  if (l.resetsAt <= now) return "reset";
  if (l.kind === "session" || l.kind === "rolling") return `in ${countdown(l.resetsAt, now)}`;
  return CYCLES.has(l.kind) && l.resetsAt - now >= 6 * DAY_S * 1000 ? monthDay(l.resetsAt) : dayClock(l.resetsAt);
}

export function windowLabel(l) {
  const s = l.windowSeconds;
  if (s === null) return l.kind === "primary" ? "Primary" : "Secondary";
  if (s === 7 * DAY_S) return "Weekly";
  if (s % DAY_S === 0) return `${s / DAY_S}-day`;
  if (s % 3600 === 0) return `${s / 3600}-hour`;
  return `${Math.max(Math.round(s / 60), 1)}-minute`;
}

export const limitName = (name) => (name === null ? "Other limit" : name === "code_review" ? "Code review" : name);

export function groupHeading(limits, i) {
  const l = limits[i];
  const prev = limits[i - 1];
  if (!prev) return l.name === null ? null : limitName(l.name);
  const sameGroup = prev.name === l.name && prev.kind === "primary" && l.kind === "secondary";
  return sameGroup ? null : limitName(l.name);
}

export function groupName(limits, i) {
  const heading = groupHeading(limits, i);
  return heading === null && i > 0 ? groupName(limits, i - 1) : heading;
}

export const monthDay = (at) => `${MONTHS[new Date(at).getMonth()]} ${new Date(at).getDate()}`;

export function windowReset(l, now) {
  if (l.resetsAt === null) return "not started";
  if (l.resetsAt <= now) return "reset";
  const ahead = l.resetsAt - now;
  if (l.windowSeconds === null ? ahead < DAY_S * 1000 : l.windowSeconds <= DAY_S) return `in ${countdown(l.resetsAt, now)}`;
  return ahead < 6 * DAY_S * 1000 ? dayClock(l.resetsAt) : monthDay(l.resetsAt);
}

export function codexCreditsText(c) {
  if (c.unlimited) return "unlimited";
  if (!c.hasCredits) return null;
  return c.balance === null ? "available" : `balance ${c.balance}`;
}

export function formatMoney(m) {
  if (!m) return null;
  const amount = (m.amountMinor / 10 ** m.exponent).toFixed(m.exponent);
  const symbol = SYMBOLS[m.currency];
  return symbol ? `${symbol}${amount}` : `${amount} ${m.currency}`;
}

export function creditsAmount(c) {
  const used = formatMoney(c.used);
  const cap = formatMoney(c.limit);
  const balance = formatMoney(c.balance);
  if (used && cap) return `${used} of ${cap}`;
  if (used) return `${used} used`;
  return balance ? `balance ${balance}` : null;
}

export function creditsDetail(c) {
  const parts = [];
  const used = formatMoney(c.used);
  const cap = formatMoney(c.limit);
  const balance = formatMoney(c.balance);
  if (used) parts.push(`${used} used`);
  if (cap) parts.push(`of ${cap}`);
  if (balance) parts.push(`· balance ${balance}`);
  if (c.autoReload !== null) parts.push(`· auto-reload ${c.autoReload ? "on" : "off"}`);
  return parts.join(" ");
}

export const CAPPED = "You've hit your monthly spend limit";

export function accountKey(a) {
  if (a.email) return [a.agent, a.email.toLowerCase(), a.organization ?? ""].join("\n");
  return a.keyId ? [a.agent, "key", a.keyId].join("\n") : null;
}

export const creditsReset = (c) => (c.resetsAt === null ? null : `Resets ${monthDay(c.resetsAt)}`);

export function since(at, now) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  if (at >= today) return clock(at);
  return today - at < 6 * DAY_S * 1000 ? dayClock(at) : `${monthDay(at)} ${clock(at)}`;
}

export const appOf = (a) => (a.source === "pi" ? "Pi" : (OWNERS[a.agent] ?? OWNERS.claude).app);

export const isProvider = (a) => a.agent === "claude" || a.agent === "codex";

export const accountName = (a) => (isProvider(a) && a.usage.error === "api-key" ? `${OWNERS[a.agent].vendor} API` : NAMES[a.agent] ?? a.label);

export const ownLabel = (a, plan) => (Object.hasOwn(NAMES, a.agent) && a.label !== PLACEHOLDERS[a.agent] && a.label !== plan ? a.label : null);

export function usedBy(accounts) {
  const apps = [...new Set(accounts.filter(isProvider).map(appOf))].sort((x, y) => (x === "Pi") - (y === "Pi"));
  return apps.length ? `used by ${apps.join(" · ")}` : null;
}

export function notice(a, next, now) {
  const u = a.usage;
  if (u.ok) return null;
  const { vendor } = OWNERS[a.agent] ?? OWNERS.claude;
  const app = appOf(a);
  if (u.error === "idle") {
    const when = u.expiredAt ? ` since ${since(u.expiredAt, now)}` : "";
    return { tone: "quiet", text: `Idle${when} · open ${app} to refresh` };
  }
  if (u.error === "rate-limited") return { tone: "warn", text: `Rate limited by ${vendor}${next ? ` · retrying ${clock(next)}` : ""}` };
  return { tone: QUIET.has(u.error) ? "quiet" : "alert", text: u.message };
}
