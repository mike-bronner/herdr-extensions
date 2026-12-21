import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REFRESH_MS, machineList, parseProbe, merge, waitMs, isDue, level, worst, limitLabel, countdown, clock, dayClock,
  resetText, formatMoney, creditsDetail, notice, windowLabel, limitName, groupHeading, windowReset, monthDay, codexCreditsText,
  groupName, creditsAmount, since, CAPPED, creditsReset, sonnetOnly, showsSonnet, accountKey, heat, heatPercent, isLight,
  accountName, ownLabel, usedBy, appOf, isProvider, grounded, sessionAndWeek,
} from "../mods/usage/usage.js";
import { CLAUDE_LOGO, ANTHROPIC_LOGO, OPENAI_LOGO, OPENCODE_LOGO, CURSOR_LOGO, COPILOT_LOGO, GROK_LOGO, KIRO_LOGO, KIMI_LOGO } from "../mods/usage/logos.js";

const NOW = Date.parse("2026-11-29T12:00:00Z");

const CLAUDE = {
  agent: "claude",
  name: ".claude",
  folder: "/Users/m/.claude",
  label: "Acme Inc",
  email: "m@example.com",
  organization: "Acme Inc",
  plan: "Max (20x)",
  usage: {
    ok: true,
    limits: [
      { kind: "session", model: null, usedPercent: 42.5, resetsAt: "2026-11-29T15:00:00.123+00:00", severity: "normal", active: true },
      { kind: "weekly_all", model: null, usedPercent: 86, resetsAt: "2026-12-02T09:00:00.247204+00:00", severity: "warning", active: true },
      { kind: "weekly_scoped", model: "Sonnet", usedPercent: 3, resetsAt: null, severity: "normal", active: false },
    ],
    credits: {
      enabled: true,
      usedPercent: 4,
      used: { amountMinor: 1250, currency: "USD", exponent: 2 },
      limit: { amountMinor: 30000, currency: "USD", exponent: 2 },
      balance: null,
      autoReload: true,
      canPurchase: true,
      disabledReason: null,
      severity: "normal",
    },
  },
};

const probe = (accounts, extra = {}) => ({ code: 0, stderr: "", stdout: JSON.stringify({ version: 1, machine: { host: "box", os: "Darwin" }, generatedAt: "x", accounts, ...extra }) });
const failed = (usage) => ({ ...CLAUDE, usage });

test("the local machine always comes first, and the remotes follow in Herdr's order", () => {
  assert.deepEqual(machineList([]), [{ name: null, layout: "ready" }]);
  assert.deepEqual(machineList([{ name: "vps", layout: "loading" }, { name: null, layout: "unavailable" }, { name: "workshop", layout: "ready" }]), [
    { name: null, layout: "unavailable" },
    { name: "vps", layout: "loading" },
    { name: "workshop", layout: "ready" },
  ]);
});

test("a probe answer becomes accounts with parsed reset times and credits", () => {
  const r = parseProbe(probe([CLAUDE]));
  assert.equal(r.ok, true);
  assert.equal(r.host, "box");
  const [a] = r.accounts;
  assert.equal(a.agent, "claude");
  assert.equal(a.folder, "/Users/m/.claude");
  assert.equal(a.label, "Acme Inc");
  assert.equal(a.plan, "Max (20x)");
  assert.deepEqual(a.usage.limits.map((l) => [l.kind, l.model, l.usedPercent, l.resetsAt, l.severity]), [
    ["session", null, 42.5, Date.parse("2026-11-29T15:00:00.123Z"), "normal"],
    ["weekly_all", null, 86, Date.parse("2026-12-02T09:00:00.247Z"), "warning"],
    ["weekly_scoped", "Sonnet", 3, null, "normal"],
  ]);
  assert.equal(a.usage.credits.used.amountMinor, 1250);
  assert.equal(a.usage.credits.autoReload, true);
});

test("an account the probe could not read keeps its stated reason", () => {
  const r = parseProbe(probe([failed({ ok: false, error: "keychain-locked", message: "The login keychain is locked." })]));
  assert.deepEqual(r.accounts[0].usage, { ok: false, error: "keychain-locked", message: "The login keychain is locked.", retryAfter: null, expiredAt: null });
});

for (const [label, usage] of [
  ["no limits list", { ok: true, credits: null }],
  ["a limit without a percent", { ok: true, limits: [{ kind: "session", resetsAt: null }], credits: null }],
  ["a limit with an unreadable reset", { ok: true, limits: [{ kind: "session", usedPercent: 1, resetsAt: "soon" }], credits: null }],
  ["credits without an enabled flag", { ok: true, limits: [], credits: { usedPercent: 1 } }],
  ["credits with a half-filled amount", { ok: true, limits: [], credits: { enabled: true, used: { amountMinor: 1 } } }],
  ["no ok flag", { limits: [] }],
]) {
  test(`an account answer with ${label} is shown as unreadable, not as figures`, () => {
    const r = parseProbe(probe([failed(usage)]));
    assert.equal(r.ok, true);
    assert.equal(r.accounts[0].usage.ok, false);
    assert.equal(r.accounts[0].usage.error, "unreadable");
  });
}

test("an entry with no agent kind is dropped, and the others still show", () => {
  const r = parseProbe(probe([{ label: "x" }, CLAUDE]));
  assert.equal(r.accounts.length, 1);
});

for (const [label, result, pattern] of [
  ["a non-zero exit", { code: 2, stdout: "", stderr: "first\nsh: xxd: not found\n" }, /code 2: sh: xxd: not found$/],
  ["a non-zero exit with no stderr", { code: 1, stdout: "", stderr: "" }, /code 1\.$/],
  ["output that is not JSON", { code: 0, stdout: "<html>", stderr: "" }, /not readable/],
  ["an unknown version", { code: 0, stdout: JSON.stringify({ version: 2, accounts: [] }), stderr: "" }, /not in a form/],
  ["no accounts list", { code: 0, stdout: JSON.stringify({ version: 1 }), stderr: "" }, /not in a form/],
]) {
  test(`${label} fails the whole machine with a stated reason`, () => {
    const r = parseProbe(result);
    assert.equal(r.ok, false);
    assert.match(r.error, pattern);
  });
}

test("a failed account keeps its last good figures and plan, and a good one replaces them", () => {
  const good = merge([], parseProbe(probe([CLAUDE])).accounts, 1000);
  assert.equal(good[0].fetchedAt, 1000);
  const limited = merge(good, parseProbe(probe([{ ...failed({ ok: false, error: "rate-limited", message: "m", retryAfter: 60 }), plan: null }])).accounts, 2000);
  assert.equal(limited[0].usage.ok, false);
  assert.equal(limited[0].kept.at, 1000);
  assert.equal(limited[0].kept.plan, "Max (20x)");
  assert.equal(limited[0].kept.usage.limits[0].usedPercent, 42.5);
  const again = merge(limited, parseProbe(probe([failed({ ok: false, error: "idle", message: "m" })])).accounts, 3000);
  assert.equal(again[0].kept.at, 1000);
  const back = merge(again, parseProbe(probe([CLAUDE])).accounts, 4000);
  assert.equal(back[0].kept, null);
  assert.equal(back[0].fetchedAt, 4000);
});

test("figures are kept only for the same agent and folder", () => {
  const good = merge([], parseProbe(probe([CLAUDE])).accounts, 1000);
  const other = merge(good, parseProbe(probe([{ ...failed({ ok: false, error: "idle", message: "m" }), folder: "/Users/m/.claude-b" }])).accounts, 2000);
  assert.equal(other[0].kept, null);
});

test("a machine is due every 15 minutes, never while a probe runs, and later when Anthropic asks", () => {
  assert.equal(isDue(undefined, NOW), true);
  assert.equal(isDue({ attempt: NOW - REFRESH_MS + 1 }, NOW), false);
  assert.equal(isDue({ attempt: NOW - REFRESH_MS }, NOW), true);
  assert.equal(isDue({ attempt: null, busy: true }, NOW), false);
  const accounts = parseProbe(probe([failed({ ok: false, error: "rate-limited", message: "m", retryAfter: 3600 }), CLAUDE])).accounts;
  assert.equal(waitMs(accounts), 3600_000);
  assert.equal(waitMs(parseProbe(probe([failed({ ok: false, error: "rate-limited", message: "m", retryAfter: 30 })])).accounts), REFRESH_MS);
  assert.equal(isDue({ attempt: NOW - REFRESH_MS, wait: 3600_000 }, NOW), false);
});

test("severity follows the usage bar: the percent, raised by a warning, and critical for anything else", () => {
  assert.deepEqual([0, 49.9, 50, 74.9, 75, 89.9, 90, 100].map((p) => level(p, "normal")), ["low", "low", "medium", "medium", "high", "high", "critical", "critical"]);
  assert.equal(level(10, null), "low");
  assert.equal(level(10, "warning"), "high");
  assert.equal(level(95, "warning"), "critical");
  assert.equal(level(10, "exceeded"), "critical");
});

test("the color blends from bright green at 0% through yellow, orange and red to burgundy at 100%", () => {
  assert.deepEqual([0, 50, 75, 90, 100].map((p) => heat(p, "normal")), ["#4ade80", "#facc15", "#fb923c", "#ef4444", "#be123c"]);
  assert.deepEqual([0, 50, 75, 90, 100].map((p) => heat(p, "normal", true)), ["#16a34a", "#ca8a04", "#ea580c", "#dc2626", "#9f1239"]);
  assert.equal(heat(25, "normal"), "#a2d54b");
  assert.equal(heat(95, "normal"), "#d72b40");
  assert.notEqual(heat(51, "normal"), heat(52, "normal"));
});

test("a warning raises the color to at least the 75% point, any other flag to the 90% point, and odd percents clamp", () => {
  assert.equal(heatPercent(30, "warning"), 75);
  assert.equal(heatPercent(86, "warning"), 86);
  assert.equal(heatPercent(10, "exceeded"), 90);
  assert.equal(heatPercent(10, null), 10);
  assert.equal(heat(30, "warning"), heat(75, "normal"));
  assert.equal(heat(-5, "normal"), "#4ade80");
  assert.equal(heat(150, "normal"), "#be123c");
  assert.equal(heat(NaN, "normal"), "#4ade80");
});

test("a light chrome color picks the light blend, and anything unreadable counts as dark", () => {
  assert.equal(isLight("#f2f1ec"), true);
  assert.equal(isLight("#ffffffcc"), true);
  assert.equal(isLight("#16181d"), false);
  for (const c of [undefined, null, "", "white", "#fff", 7]) assert.equal(isLight(c), false, String(c));
});

test("the tightest open limit decides an account's level, and a passed reset does not count", () => {
  const limits = [
    { kind: "session", usedPercent: 95, resetsAt: NOW - 1, severity: "normal" },
    { kind: "weekly_all", usedPercent: 60, resetsAt: NOW + 1, severity: "normal" },
    { kind: "weekly_scoped", usedPercent: 70, resetsAt: null, severity: "normal" },
  ];
  assert.deepEqual(worst(limits, NOW), { limit: limits[2], level: "medium" });
  assert.equal(worst([limits[0]], NOW), null);
});

test("limits read as 5-hour, Weekly and the model's name", () => {
  assert.equal(limitLabel({ kind: "session" }), "5-hour");
  assert.equal(limitLabel({ kind: "weekly_all" }), "Weekly");
  assert.equal(limitLabel({ kind: "weekly_scoped", model: "Opus" }), "Opus");
  assert.equal(limitLabel({ kind: "weekly_scoped", model: null }), "Weekly scoped");
  assert.equal(limitLabel({ kind: "monthly_extra", model: null }), "monthly extra");
});

test("the 5-hour reset counts down, and the weekly ones give the day and time", () => {
  assert.equal(countdown(NOW + 42 * 60_000, NOW), "42m");
  assert.equal(countdown(NOW + 20_000, NOW), "1m");
  assert.equal(countdown(NOW + (2 * 60 + 15) * 60_000, NOW), "2h 15m");
  assert.equal(countdown(NOW + (3 * 24 + 4) * 3600_000, NOW), "3d 4h");
  assert.equal(countdown(NOW, NOW), "now");
  const at = new Date(2026, 11, 2, 9, 0).getTime();
  assert.equal(clock(at), "9am");
  assert.equal(clock(new Date(2026, 11, 2, 14, 5).getTime()), "2:05pm");
  assert.equal(clock(new Date(2026, 11, 2, 0, 30).getTime()), "12:30am");
  assert.equal(dayClock(at), "Wed 9am");
  assert.equal(resetText({ kind: "session", resetsAt: NOW + 42 * 60_000 }, NOW), "in 42m");
  assert.equal(resetText({ kind: "weekly_all", resetsAt: at }, NOW), "Wed 9am");
  assert.equal(resetText({ kind: "weekly_scoped", resetsAt: null }, NOW), "not started");
  assert.equal(resetText({ kind: "weekly_all", resetsAt: NOW - 1 }, NOW), "reset");
});

test("money reads in its currency's minor units", () => {
  assert.equal(formatMoney({ amountMinor: 1250, currency: "USD", exponent: 2 }), "$12.50");
  assert.equal(formatMoney({ amountMinor: 500, currency: "JPY", exponent: 0 }), "¥500");
  assert.equal(formatMoney({ amountMinor: 1999, currency: "CHF", exponent: 2 }), "19.99 CHF");
  assert.equal(formatMoney(null), null);
});

test("the credits line gives what is used, the cap, the balance and auto-reload when known", () => {
  const c = parseProbe(probe([CLAUDE])).accounts[0].usage.credits;
  assert.equal(creditsDetail(c), "$12.50 used of $300.00 · auto-reload on");
  assert.equal(creditsDetail({ ...c, balance: { amountMinor: 700, currency: "USD", exponent: 2 }, autoReload: null }), "$12.50 used of $300.00 · balance $7.00");
});

test("each failure reason reads as its own notice", () => {
  const at = new Date(2026, 10, 29, 15, 12).getTime();
  assert.equal(notice({ usage: { ok: true } }), null);
  assert.deepEqual(notice({ usage: { ok: false, error: "idle", expiredAt: at } }, null, at), { tone: "quiet", text: "Idle since 3:12pm · open Claude Code to refresh" });
  assert.deepEqual(notice({ usage: { ok: false, error: "idle", expiredAt: null } }), { tone: "quiet", text: "Idle · open Claude Code to refresh" });
  assert.deepEqual(notice({ usage: { ok: false, error: "rate-limited" } }, at), { tone: "warn", text: "Rate limited by Anthropic · retrying 3:12pm" });
  assert.deepEqual(notice({ usage: { ok: false, error: "keychain-locked", message: "The login keychain is locked." } }), { tone: "alert", text: "The login keychain is locked." });
});

test("noon and the half hour after it read as pm", () => {
  assert.equal(clock(new Date(2026, 11, 2, 12, 0).getTime()), "12pm");
  assert.equal(clock(new Date(2026, 11, 2, 12, 30).getTime()), "12:30pm");
  assert.equal(clock(new Date(2026, 11, 2, 11, 59).getTime()), "11:59am");
});

test("the countdown counts whole minutes, rounding the seconds first", () => {
  assert.equal(countdown(NOW + 59 * 60_000 + 30_000, NOW), "59m");
  assert.equal(countdown(NOW + 59 * 60_000 + 59_600, NOW), "1h 0m");
  assert.equal(countdown(NOW + 3600_000, NOW), "1h 0m");
});

for (const exponent of [-1, 7]) {
  test(`an amount with exponent ${exponent} makes the account unreadable`, () => {
    const c = CLAUDE.usage.credits;
    const r = parseProbe(probe([failed({ ...CLAUDE.usage, credits: { ...c, used: { ...c.used, exponent } } })]));
    assert.equal(r.accounts[0].usage.error, "unreadable");
  });
}

test("amounts with exponent 0 and 6 are read", () => {
  const c = CLAUDE.usage.credits;
  for (const exponent of [0, 6]) {
    const r = parseProbe(probe([failed({ ...CLAUDE.usage, credits: { ...c, used: { ...c.used, exponent } } })]));
    assert.equal(r.accounts[0].usage.ok, true);
  }
});

const CODEX = {
  agent: "codex",
  name: ".codex",
  folder: "/Users/m/.codex",
  label: "coder",
  email: "coder@example.com",
  organization: null,
  plan: "Pro",
  usage: {
    ok: true,
    limitReached: true,
    limits: [
      { kind: "primary", name: null, usedPercent: 12.5, windowSeconds: 18000, resetsAt: "2026-12-29T13:16:02Z" },
      { kind: "secondary", name: null, usedPercent: 40, windowSeconds: 604800, resetsAt: "2026-12-30T00:00:00Z" },
      { kind: "primary", name: "GPT-5-Codex-Spark", usedPercent: 100, windowSeconds: 18000, resetsAt: null },
    ],
    credits: { hasCredits: true, unlimited: false, balance: "12.50" },
  },
};
const codexWith = (usage) => ({ ...CODEX, usage: { ...CODEX.usage, ...usage } });

test("a Codex account in the probe's shape is read with its windows, names and credits", () => {
  const [a] = parseProbe(probe([CODEX])).accounts;
  assert.equal(a.agent, "codex");
  assert.equal(a.plan, "Pro");
  assert.deepEqual(a.usage, {
    ok: true,
    limits: [
      { kind: "primary", name: null, windowSeconds: 18000, usedPercent: 12.5, resetsAt: Date.parse("2026-12-29T13:16:02Z"), severity: "normal" },
      { kind: "secondary", name: null, windowSeconds: 604800, usedPercent: 40, resetsAt: Date.parse("2026-12-30T00:00:00Z"), severity: "normal" },
      { kind: "primary", name: "GPT-5-Codex-Spark", windowSeconds: 18000, usedPercent: 100, resetsAt: null, severity: "normal" },
    ],
    credits: { hasCredits: true, unlimited: false, balance: "12.50" },
  });
});

test("the live Go plan answer, with one 30-day window and no credits, is read", () => {
  const go = { ...CODEX, plan: "Go", usage: { ok: true, limitReached: false, limits: [{ kind: "primary", name: null, usedPercent: 0, windowSeconds: 2592000, resetsAt: "2026-12-29T13:16:02Z" }], credits: { hasCredits: false, unlimited: false, balance: null } } };
  const [a] = parseProbe(probe([go])).accounts;
  assert.equal(a.usage.ok, true);
  assert.equal(windowLabel(a.usage.limits[0]), "30-day");
  assert.deepEqual(a.usage.credits, { hasCredits: false, unlimited: false, balance: null });
});

test("a Codex window with no length and credits left out are still read", () => {
  const [a] = parseProbe(probe([codexWith({ limits: [{ kind: "secondary", name: "code_review", usedPercent: 3, windowSeconds: null, resetsAt: null }], credits: null })])).accounts;
  assert.deepEqual(a.usage.limits[0], { kind: "secondary", name: "code_review", windowSeconds: null, usedPercent: 3, resetsAt: null, severity: "normal" });
  assert.equal(a.usage.credits, null);
});

test("a Codex answer with no limits reads as no data", () => {
  const [a] = parseProbe(probe([codexWith({ limits: [] })])).accounts;
  assert.deepEqual([a.usage.ok, a.usage.error], [false, "no-data"]);
  assert.match(a.usage.message, /no plan limits/);
});

test("a Codex failure keeps its reason, wait and expiry", () => {
  const [a] = parseProbe(probe([{ ...CODEX, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 60 } }])).accounts;
  assert.deepEqual(a.usage, { ok: false, error: "rate-limited", message: "m", retryAfter: 60, expiredAt: null });
  assert.equal(waitMs([a]), REFRESH_MS);
});

const codexWindow = (over) => ({ ...CODEX.usage.limits[0], ...over });
for (const [label, usage] of [
  ["a window of another kind", { limits: [codexWindow({ kind: "session" })] }],
  ["a window without a percent", { limits: [codexWindow({ usedPercent: "12" })] }],
  ["a window with a numeric name", { limits: [codexWindow({ name: 3 })] }],
  ["a window with no name field", { limits: [{ kind: "primary", usedPercent: 1, windowSeconds: 60, resetsAt: null }] }],
  ["a window with a text length", { limits: [codexWindow({ windowSeconds: "18000" })] }],
  ["a window with no length field", { limits: [{ kind: "primary", name: null, usedPercent: 1, resetsAt: null }] }],
  ["a window with an unreadable reset", { limits: [codexWindow({ resetsAt: "soon" })] }],
  ["credits in Claude's shape", { credits: { enabled: true, usedPercent: 1, used: null, limit: null, balance: null } }],
  ["credits without an unlimited flag", { credits: { hasCredits: true, balance: "1" } }],
  ["credits with a numeric balance", { credits: { hasCredits: true, unlimited: false, balance: 1 } }],
  ["credits with no balance field", { credits: { hasCredits: true, unlimited: false } }],
  ["credits that are text", { credits: "none" }],
]) {
  test(`a Codex answer with ${label} is shown as unreadable`, () => {
    const [a] = parseProbe(probe([codexWith(usage)])).accounts;
    assert.deepEqual([a.usage.ok, a.usage.error], [false, "unreadable"]);
  });
}

test("Codex windows read by their length, never as primary or secondary when the length is known", () => {
  const w = (windowSeconds, kind = "primary") => windowLabel({ kind, windowSeconds });
  assert.equal(w(18000), "5-hour");
  assert.equal(w(604800, "secondary"), "Weekly");
  assert.equal(w(2592000), "30-day");
  assert.equal(w(86400), "1-day");
  assert.equal(w(1209600), "14-day");
  assert.equal(w(3600), "1-hour");
  assert.equal(w(900), "15-minute");
  assert.equal(w(20), "1-minute");
  assert.equal(w(null), "Primary");
  assert.equal(w(null, "secondary"), "Secondary");
});

test("the code review limit reads as Code review, and other names as they are", () => {
  assert.equal(limitName("code_review"), "Code review");
  assert.equal(limitName("GPT-5-Codex-Spark"), "GPT-5-Codex-Spark");
  assert.equal(limitName(null), "Other limit");
});

test("a Codex reset counts down for short windows, gives the day within the week, and the date beyond it", () => {
  const at = (ms, windowSeconds) => windowReset({ windowSeconds, resetsAt: NOW + ms }, NOW);
  assert.equal(windowReset({ windowSeconds: 18000, resetsAt: null }, NOW), "not started");
  assert.equal(at(-1, 18000), "reset");
  assert.equal(at(0, 18000), "reset");
  assert.equal(at(42 * 60_000, 18000), "in 42m");
  assert.equal(at(20 * 3600_000, 86400), "in 20h 0m");
  assert.equal(at(5 * 3600_000, 604800), dayClock(NOW + 5 * 3600_000));
  assert.equal(at(6 * 86400_000 - 1, 2592000), dayClock(NOW + 6 * 86400_000 - 1));
  assert.equal(at(6 * 86400_000, 2592000), monthDay(NOW + 6 * 86400_000));
  assert.equal(at(5 * 3600_000, null), "in 5h 0m");
  assert.equal(at(2 * 86400_000, null), dayClock(NOW + 2 * 86400_000));
  assert.equal(monthDay(new Date(2026, 11, 29, 13, 16).getTime()), "Dec 29");
  assert.equal(monthDay(new Date(2027, 0, 3).getTime()), "Jan 3");
});

test("Codex credits read as unlimited, the balance, available, or nothing when the plan has none", () => {
  assert.equal(codexCreditsText({ hasCredits: true, unlimited: true, balance: "5" }), "unlimited");
  assert.equal(codexCreditsText({ hasCredits: false, unlimited: true, balance: null }), "unlimited");
  assert.equal(codexCreditsText({ hasCredits: true, unlimited: false, balance: "12.50" }), "balance 12.50");
  assert.equal(codexCreditsText({ hasCredits: true, unlimited: false, balance: null }), "available");
  assert.equal(codexCreditsText({ hasCredits: false, unlimited: false, balance: "0" }), null);
});

test("Codex notices name Codex and OpenAI, and the no-limits reasons read quietly", () => {
  const at = new Date(2026, 10, 29, 15, 12).getTime();
  const codexNotice = (usage, next) => notice({ agent: "codex", usage: { ok: false, ...usage } }, next);
  assert.deepEqual(notice({ agent: "codex", usage: { ok: false, error: "idle", expiredAt: at } }, null, at), { tone: "quiet", text: "Idle since 3:12pm · open Codex to refresh" });
  assert.deepEqual(codexNotice({ error: "rate-limited" }, at), { tone: "warn", text: "Rate limited by OpenAI · retrying 3:12pm" });
  assert.deepEqual(codexNotice({ error: "no-data", message: "none" }), { tone: "quiet", text: "none" });
  assert.deepEqual(codexNotice({ error: "api-key", message: "key" }), { tone: "quiet", text: "key" });
  for (const error of ["not-signed-in", "keyring-store", "credentials-unreadable", "token-rejected", "network", "http-error", "bad-response", "no-curl"]) {
    assert.deepEqual(codexNotice({ error, message: error }), { tone: "alert", text: error });
  }
  assert.deepEqual(notice({ agent: "claude", usage: { ok: false, error: "rate-limited" } }, at), { tone: "warn", text: "Rate limited by Anthropic · retrying 3:12pm" });
});

test("a failed Codex account keeps its last good figures", () => {
  const good = merge([], parseProbe(probe([CODEX])).accounts, 1000);
  const idle = merge(good, parseProbe(probe([{ ...CODEX, usage: { ok: false, error: "idle", message: "m", expiredAt: null } }])).accounts, 2000);
  assert.equal(idle[0].kept.usage.limits[1].usedPercent, 40);
  assert.equal(idle[0].kept.plan, "Pro");
});

for (const base of [CLAUDE, CODEX]) {
  test(`a ${base.agent} folder that answered ok and then answers api-key keeps no figures and no plan`, () => {
    const keyed = { ...base, plan: null, usage: { ok: false, error: "api-key", message: "m" } };
    const good = merge([], parseProbe(probe([base])).accounts, 1000);
    assert.equal(merge(good, parseProbe(probe([keyed])).accounts, 2000)[0].kept, null);
    const limited = merge(good, parseProbe(probe([{ ...base, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 60 } }])).accounts, 2000);
    assert.equal(limited[0].kept.plan, base.plan);
    assert.equal(merge(limited, parseProbe(probe([keyed])).accounts, 3000)[0].kept, null);
  });
}

test("a Codex window of length 0 reads as an unknown length, not as an unreadable account", () => {
  const [a] = parseProbe(probe([codexWith({ limits: [codexWindow({ windowSeconds: 0 })] })])).accounts;
  assert.equal(a.usage.ok, true);
  assert.equal(a.usage.limits[0].windowSeconds, null);
  assert.equal(windowLabel(a.usage.limits[0]), "Primary");
});

test("an empty Codex balance reads as no balance", () => {
  const [a] = parseProbe(probe([codexWith({ credits: { hasCredits: true, unlimited: false, balance: "" } })])).accounts;
  assert.equal(a.usage.credits.balance, null);
  assert.equal(codexCreditsText(a.usage.credits), "available");
});

test("each Codex limit group after the first gets its own heading, an unnamed one included", () => {
  const l = (kind, name) => ({ kind, name });
  const headings = (limits) => limits.map((_, i) => groupHeading(limits, i));
  assert.deepEqual(headings([l("primary", null), l("secondary", null), l("primary", "code_review"), l("secondary", "code_review"), l("primary", null), l("primary", "Spark")]), [null, null, "Code review", null, "Other limit", "Spark"]);
  assert.deepEqual(headings([l("primary", null), l("secondary", null), l("primary", null), l("secondary", null)]), [null, null, "Other limit", null]);
  assert.deepEqual(headings([l("secondary", null), l("secondary", null)]), [null, "Other limit"]);
  assert.deepEqual(headings([l("primary", "code_review"), l("primary", null)]), ["Code review", "Other limit"]);
});

test("a time from today reads as a clock, one from the six days before as day and clock, and older with its date", () => {
  const now = new Date(2026, 10, 29, 9, 0).getTime();
  assert.equal(since(new Date(2026, 10, 29, 0, 0).getTime(), now), "12am");
  assert.equal(since(new Date(2026, 10, 28, 23, 59).getTime(), now), "Sat 11:59pm");
  assert.equal(since(new Date(2026, 10, 27, 14, 46).getTime(), now), "Fri 2:46pm");
  assert.equal(since(new Date(2026, 10, 23, 0, 1).getTime(), now), "Mon 12:01am");
  assert.equal(since(new Date(2026, 10, 22, 23, 59).getTime(), now), "Nov 22 11:59pm");
  assert.deepEqual(notice({ usage: { ok: false, error: "idle", expiredAt: new Date(2026, 10, 27, 14, 46).getTime() } }, null, now), { tone: "quiet", text: "Idle since Fri 2:46pm · open Claude Code to refresh" });
});

test("each Codex limit carries its group's name, the second window of a group included", () => {
  const l = (kind, name) => ({ kind, name });
  const names = (limits) => limits.map((_, i) => groupName(limits, i));
  assert.deepEqual(names([l("primary", null), l("secondary", null), l("primary", "code_review"), l("secondary", "code_review"), l("primary", null), l("secondary", null), l("primary", "Spark")]), [null, null, "Code review", "Code review", "Other limit", "Other limit", "Spark"]);
});

test("the credits amount gives used of cap, else used, else the balance", () => {
  const m = (cents) => ({ amountMinor: cents, currency: "USD", exponent: 2 });
  assert.equal(creditsAmount({ used: m(1250), limit: m(30000), balance: m(700) }), "$12.50 of $300.00");
  assert.equal(creditsAmount({ used: m(1250), limit: null, balance: m(700) }), "$12.50 used");
  assert.equal(creditsAmount({ used: null, limit: m(30000), balance: m(700) }), "balance $7.00");
  assert.equal(creditsAmount({ used: null, limit: null, balance: null }), null);
});

test("credits carry the cap flag and their reset time from the probe", () => {
  const credits = { ...CLAUDE.usage.credits, enabled: false, capped: true, resetsAt: "2026-12-01T00:00:00+00:00" };
  const [a] = parseProbe(probe([{ ...CLAUDE, usage: { ...CLAUDE.usage, credits } }])).accounts;
  assert.equal(a.usage.credits.capped, true);
  assert.equal(a.usage.credits.usedPercent, 100);
  assert.equal(a.usage.credits.resetsAt, Date.parse("2026-12-01T00:00:00+00:00"));
  const [z] = parseProbe(probe([{ ...CLAUDE, usage: { ...CLAUDE.usage, credits: { ...credits, usedPercent: 0 } } }])).accounts;
  assert.equal(z.usage.credits.usedPercent, 100);
  const [b] = parseProbe(probe([CLAUDE])).accounts;
  assert.equal(b.usage.credits.capped, false);
  assert.equal(b.usage.credits.resetsAt, null);
});

for (const [what, patch] of [["a cap flag that is not true or false", { capped: "yes" }], ["a reset time that is not a date", { resetsAt: "soon" }]]) {
  test(`credits with ${what} make the account unreadable`, () => {
    const [a] = parseProbe(probe([{ ...CLAUDE, usage: { ...CLAUDE.usage, credits: { ...CLAUDE.usage.credits, ...patch } } }])).accounts;
    assert.equal(a.usage.ok, false);
    assert.equal(a.usage.error, "unreadable");
  });
}

test("the credits reset reads as /usage says it, and a capped account gets /usage's line", () => {
  assert.equal(creditsReset({ resetsAt: new Date(2026, 11, 1).getTime() }), "Resets Dec 1");
  assert.equal(creditsReset({ resetsAt: null }), null);
  assert.equal(CAPPED, "You've hit your monthly spend limit");
});

for (const [planType, shown] of [["max", true], ["MAX", true], ["team", true], [null, true], ["pro", false], ["enterprise", false], ["free", false]]) {
  test(`the Sonnet-only weekly limit ${shown ? "shows" : "is left out"} for plan type ${planType}, as /usage does, whatever the shown plan name`, () => {
    const [a] = parseProbe(probe([{ ...CLAUDE, plan: "Max (20x)", planType }])).accounts;
    assert.equal(a.planType, planType?.toLowerCase() ?? null);
    assert.equal(a.usage.limits.some((l) => l.model === "Sonnet"), shown);
    assert.equal(a.usage.limits.length, shown ? 3 : 2);
  });
}

test("the plan rule reads the plan type, not the plan's display name", () => {
  assert.deepEqual(["max", "team", null, "pro", "enterprise", "Max"].map(showsSonnet), [true, true, true, false, false, false]);
  const [a] = parseProbe(probe([{ ...CLAUDE, plan: "Pro", planType: "team" }])).accounts;
  assert.equal(a.usage.limits.length, 3);
  const [b] = parseProbe(probe([{ ...CLAUDE, plan: "Max", planType: "pro" }])).accounts;
  assert.equal(b.usage.limits.length, 2);
  const [c] = parseProbe(probe([{ ...CLAUDE, planType: 7 }])).accounts;
  assert.equal(c.planType, null);
});

test("an account keeps its organization, and its key joins agent, email in any case, and organization", () => {
  const [a] = parseProbe(probe([CLAUDE])).accounts;
  assert.equal(a.organization, "Acme Inc");
  assert.equal(accountKey(a), "claude\nm@example.com\nAcme Inc");
  assert.equal(accountKey({ ...a, email: "M@Example.com" }), accountKey(a));
  assert.notEqual(accountKey({ ...a, organization: null }), accountKey(a));
  assert.notEqual(accountKey({ ...a, agent: "codex" }), accountKey(a));
  assert.equal(accountKey({ ...a, email: null }), null);
});

const GO = {
  agent: "opencode", name: "opencode", folder: "opencode/ab12cd34", label: "Acme Go", email: null, organization: null, keyId: "ab12cd34", plan: "Go", planType: "go",
  usage: { ok: true, limits: [
    { kind: "rolling", usedPercent: 30, resetsAt: "2026-11-29T14:00:00.000Z" },
    { kind: "weekly", usedPercent: 100, resetsAt: "2026-12-01T00:00:00.000Z" },
    { kind: "monthly", usedPercent: 50, resetsAt: "2026-12-20T00:00:00.000Z" },
  ] },
};

test("an OpenCode Go account keeps its key id, plan and three windows, with no credits", () => {
  const [a] = parseProbe(probe([GO])).accounts;
  assert.deepEqual([a.agent, a.label, a.keyId, a.plan, a.planType], ["opencode", "Acme Go", "ab12cd34", "Go", "go"]);
  assert.deepEqual(a.usage, { ok: true, credits: null, limits: [
    { kind: "rolling", model: null, usedPercent: 30, resetsAt: Date.parse("2026-11-29T14:00:00.000Z"), severity: "normal" },
    { kind: "weekly", model: null, usedPercent: 100, resetsAt: Date.parse("2026-12-01T00:00:00.000Z"), severity: "normal" },
    { kind: "monthly", model: null, usedPercent: 50, resetsAt: Date.parse("2026-12-20T00:00:00.000Z"), severity: "normal" },
  ] });
});

test("an OpenCode window of an unknown kind, or without a percent, makes the account unreadable, and no windows is no-data", () => {
  const usage = (limits) => parseProbe(probe([{ ...GO, usage: { ok: true, limits } }])).accounts[0].usage;
  assert.equal(usage([{ kind: "daily", usedPercent: 1, resetsAt: null }]).error, "unreadable");
  assert.equal(usage([{ kind: "weekly", usedPercent: "1", resetsAt: null }]).error, "unreadable");
  assert.equal(usage([{ kind: "weekly", usedPercent: 1, resetsAt: "soon" }]).error, "unreadable");
  assert.equal(usage([]).error, "no-data");
  assert.equal(notice(parseProbe(probe([{ ...GO, usage: { ok: true, limits: [] } }])).accounts[0], null, NOW).tone, "quiet");
});

test("OpenCode windows read 5-hour, Weekly and Monthly, with a countdown, a day, or a date", () => {
  const [a] = parseProbe(probe([GO])).accounts;
  assert.deepEqual(a.usage.limits.map(limitLabel), ["5-hour", "Weekly", "Monthly"]);
  const [rolling, weekly, monthly] = a.usage.limits;
  assert.equal(resetText(rolling, NOW), "in 2h 0m");
  assert.match(resetText(weekly, NOW), /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) /);
  assert.equal(resetText(monthly, NOW), monthDay(monthly.resetsAt));
  assert.match(resetText({ ...monthly, resetsAt: NOW + 2 * 86400_000 }, NOW), /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) /);
  assert.equal(resetText({ ...rolling, resetsAt: null }, NOW), "not started");
});

test("two copies of one Go key share an account key, and another key or another agent does not", () => {
  const [a] = parseProbe(probe([GO])).accounts;
  assert.equal(accountKey(a), "opencode\nkey\nab12cd34");
  assert.notEqual(accountKey({ ...a, keyId: "ffff0000" }), accountKey(a));
  assert.equal(accountKey({ ...a, keyId: null }), null);
  assert.equal(accountKey({ ...a, email: "m@example.com" }), "opencode\nm@example.com\n");
});

test("OpenCode reasons name OpenCode", () => {
  const a = parseProbe(probe([{ ...GO, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 60 } }])).accounts[0];
  assert.match(notice(a, NOW + 60_000, NOW).text, /^Rate limited by OpenCode/);
  const b = parseProbe(probe([{ ...GO, usage: { ok: false, error: "no-go-plan", message: "This OpenCode account has no Go subscription." } }])).accounts[0];
  assert.deepEqual(notice(b, null, NOW), { tone: "quiet", text: "This OpenCode account has no Go subscription." });
  const c = parseProbe(probe([{ ...GO, usage: { ok: false, error: "idle", message: "m", expiredAt: NOW - 60_000 } }])).accounts[0];
  assert.match(notice(c, null, NOW).text, /open OpenCode to refresh$/);
});

const CURSOR = {
  agent: "cursor", name: "cursor", folder: "cursor/ab12cd34", label: "Cursor", email: null, organization: null, keyId: "cd34ef56", plan: "Pro", planType: "pro",
  usage: { ok: true, limits: [
    { kind: "plan", usedPercent: 42.5, resetsAt: "2026-12-29T19:30:49.134Z" },
    { kind: "api", usedPercent: 7, resetsAt: "2026-12-29T19:30:49.134Z" },
  ] },
};

test("a Cursor account keeps its key id, plan and its Plan and API buckets, read with the cycle's reset", () => {
  const [a] = parseProbe(probe([CURSOR])).accounts;
  assert.deepEqual([a.agent, a.keyId, a.plan, a.planType], ["cursor", "cd34ef56", "Pro", "pro"]);
  assert.deepEqual(a.usage.limits.map(limitLabel), ["Plan", "API"]);
  assert.equal(resetText(a.usage.limits[0], NOW), "Dec 29");
  assert.match(resetText({ ...a.usage.limits[1], resetsAt: NOW + 86400_000 }, NOW), /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) /);
  assert.equal(accountKey(a), "cursor\nkey\ncd34ef56");
  assert.equal(parseProbe(probe([{ ...CURSOR, usage: { ok: true, limits: [{ kind: "rolling", usedPercent: 1, resetsAt: null }] } }])).accounts[0].usage.error, "unreadable");
  assert.equal(parseProbe(probe([{ ...CURSOR, usage: { ok: true, limits: [] } }])).accounts[0].usage.error, "no-data");
});

test("Cursor reasons name Cursor and its CLI", () => {
  const a = parseProbe(probe([{ ...CURSOR, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 30 } }])).accounts[0];
  assert.match(notice(a, NOW + 60_000, NOW).text, /^Rate limited by Cursor/);
  const b = parseProbe(probe([{ ...CURSOR, usage: { ok: false, error: "idle", message: "m", expiredAt: NOW - 60_000 } }])).accounts[0];
  assert.match(notice(b, null, NOW).text, /open cursor-agent to refresh$/);
});

test("the Cursor logo file is Herdr's Cursor shape alone, cropped to its bounds, in the text color", () => {
  assert.equal(CURSOR_LOGO, "mods/usage/cursor.svg");
  const file = readFileSync(new URL("../mods/usage/cursor.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.match(file, /d="M22\.106 5\.68L12\.5\.135/);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /viewBox="1\.47 0 21\.06 24"/);
});

test("an account keeps a Pi source, and nothing else counts as one", () => {
  const accounts = parseProbe(probe([{ ...CLAUDE, source: "pi" }, { ...CLAUDE, source: "other" }, CLAUDE])).accounts;
  assert.deepEqual(accounts.map((a) => a.source), ["pi", null, null]);
  assert.equal(accountKey(accounts[0]), accountKey(accounts[2]));
});

const COPILOT = {
  agent: "copilot", name: "copilot", folder: "copilot/ab12cd34", label: "octo-cat", email: null, organization: null, keyId: "ab12cd34", plan: "Business", planType: "business",
  usage: { ok: true, limits: [{ kind: "ai_credits", usedPercent: 62.5, resetsAt: "2026-12-20T00:00:00.000Z" }], credits: null },
};

test("a Copilot account keeps its allowance, read as Credits or Premium with a date reset", () => {
  const [a] = parseProbe(probe([COPILOT])).accounts;
  assert.deepEqual([a.agent, a.label, a.keyId, a.plan, a.planType], ["copilot", "octo-cat", "ab12cd34", "Business", "business"]);
  assert.equal(limitLabel(a.usage.limits[0]), "Credits");
  assert.equal(limitLabel({ ...a.usage.limits[0], kind: "premium_requests" }), "Premium");
  assert.equal(resetText(a.usage.limits[0], NOW), monthDay(a.usage.limits[0].resetsAt));
  assert.equal(accountKey(a), "copilot\nkey\nab12cd34");
});

test("an unlimited Copilot plan has no limit and says unlimited, and an odd credits field is unreadable", () => {
  const [a] = parseProbe(probe([{ ...COPILOT, usage: { ok: true, limits: [], credits: { label: "Credits", unlimited: true } } }])).accounts;
  assert.deepEqual(a.usage, { ok: true, limits: [], credits: { label: "Credits", unlimited: true } });
  assert.equal(worst(a.usage.limits, NOW), null);
  for (const credits of [{ label: "Credits", unlimited: false }, { unlimited: true }, "unlimited"]) {
    assert.equal(parseProbe(probe([{ ...COPILOT, usage: { ok: true, limits: [], credits } }])).accounts[0].usage.error, "unreadable");
  }
});

test("Copilot reasons name GitHub, and no Copilot access is quiet", () => {
  const a = parseProbe(probe([{ ...COPILOT, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 30 } }])).accounts[0];
  assert.match(notice(a, NOW + 60_000, NOW).text, /^Rate limited by GitHub/);
  const b = parseProbe(probe([{ ...COPILOT, usage: { ok: false, error: "no-copilot", message: "GitHub says this account has no Copilot access (HTTP 404)." } }])).accounts[0];
  assert.equal(notice(b, null, NOW).tone, "quiet");
});

test("the Copilot logo file is Herdr's Copilot shape alone, cropped to its bounds, in the text color", () => {
  assert.equal(COPILOT_LOGO, "mods/usage/copilot.svg");
  const file = readFileSync(new URL("../mods/usage/copilot.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.match(file, /d="M19\.245 5\.364/);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /viewBox="0 2\.5 24 19"/);
});

const GROK = {
  agent: "grok", name: "grok", folder: "/u/.grok", label: "grok", email: "grok@example.com", organization: null, keyId: "aa11bb22", plan: "SuperGrok", planType: "supergrok",
  usage: { ok: true, limits: [{ kind: "weekly", usedPercent: 41.5, resetsAt: "2026-12-02T00:00:00Z" }, { kind: "monthly", usedPercent: 30, resetsAt: "2026-12-20T00:00:00Z" }] },
};

test("a Grok account keeps its weekly and monthly windows, named and reset like the others", () => {
  const [a] = parseProbe(probe([GROK])).accounts;
  assert.deepEqual([a.agent, a.label, a.email, a.plan, a.planType], ["grok", "grok", "grok@example.com", "SuperGrok", "supergrok"]);
  assert.deepEqual(a.usage.limits.map(limitLabel), ["Weekly", "Monthly"]);
  assert.match(resetText(a.usage.limits[0], NOW), /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) /);
  assert.equal(resetText(a.usage.limits[1], NOW), monthDay(a.usage.limits[1].resetsAt));
  assert.equal(accountKey(a), "grok\ngrok@example.com\n");
  assert.equal(parseProbe(probe([{ ...GROK, usage: { ok: true, limits: [] } }])).accounts[0].usage.error, "no-data");
  assert.equal(parseProbe(probe([{ ...GROK, usage: { ok: true, limits: [{ kind: "rolling", usedPercent: 1, resetsAt: null }] } }])).accounts[0].usage.error, "unreadable");
});

test("Grok reasons name xAI and the Grok CLI", () => {
  const a = parseProbe(probe([{ ...GROK, usage: { ok: false, error: "rate-limited", message: "m", retryAfter: 30 } }])).accounts[0];
  assert.match(notice(a, NOW + 60_000, NOW).text, /^Rate limited by xAI/);
  const b = parseProbe(probe([{ ...GROK, usage: { ok: false, error: "idle", message: "m", expiredAt: NOW - 60_000 } }])).accounts[0];
  assert.match(notice(b, null, NOW).text, /open the Grok CLI to refresh$/);
});

test("the Grok logo file is Herdr's Grok shape alone, cropped to its bounds, in the text color", () => {
  assert.equal(GROK_LOGO, "mods/usage/grok.svg");
  const file = readFileSync(new URL("../mods/usage/grok.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.match(file, /d="M9\.27 15\.29l7\.978-5\.897/);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /viewBox="0 0\.5 24 23\.04"/);
});

const KIRO = {
  agent: "kiro", name: "kiro", folder: "/u/kiro/data.sqlite3", label: "Kiro", email: null, organization: null, keyId: null, plan: null, planType: null,
  usage: { ok: true, limits: [{ kind: "monthly_credits", usedPercent: 12.5, resetsAt: "2026-12-20T00:00:00Z" }] },
};

test("a Kiro account keeps its monthly credits, read as Credits with a date reset", () => {
  const [a] = parseProbe(probe([KIRO])).accounts;
  assert.deepEqual([a.agent, a.label, a.plan], ["kiro", "Kiro", null]);
  assert.equal(limitLabel(a.usage.limits[0]), "Credits");
  assert.equal(resetText(a.usage.limits[0], NOW), monthDay(a.usage.limits[0].resetsAt));
  assert.equal(accountKey(a), null);
  assert.equal(parseProbe(probe([{ ...KIRO, usage: { ok: true, limits: [] } }])).accounts[0].usage.error, "no-data");
  assert.equal(parseProbe(probe([{ ...KIRO, usage: { ok: true, limits: [{ kind: "weekly", usedPercent: 1, resetsAt: null }] } }])).accounts[0].usage.error, "unreadable");
});

test("Kiro reasons name Kiro and its CLI, and bonus credits are a quiet reason", () => {
  const a = parseProbe(probe([{ ...KIRO, usage: { ok: false, error: "idle", message: "m", expiredAt: null } }])).accounts[0];
  assert.match(notice(a, null, NOW).text, /open the Kiro CLI to refresh$/);
  const b = parseProbe(probe([{ ...KIRO, usage: { ok: false, error: "bonus-credits", message: "m" } }])).accounts[0];
  assert.equal(notice(b, null, NOW).tone, "quiet");
});

test("the Kiro logo file is the ghost alone, without the purple square, with its eyes cut out", () => {
  assert.equal(KIRO_LOGO, "mods/usage/kiro.svg");
  const file = readFileSync(new URL("../mods/usage/kiro.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.equal(file.match(/M/g).length, 3);
  assert.doesNotMatch(file, /rect|9046FF|mask|fill="(white|black)"/i);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /fill-rule="evenodd"/);
  assert.match(file, /viewBox="262 200 666 800"/);
});

const KIMI = {
  agent: "kimi", name: "kimi", folder: "/u/.kimi-code", label: "Kimi", email: null, organization: null, keyId: null, plan: "Advanced", planType: "advanced",
  usage: { ok: true, limits: [
    { kind: "rolling", usedPercent: 69.5, resetsAt: "2026-11-29T14:00:00Z" },
    { kind: "weekly", usedPercent: 10, resetsAt: "2026-12-02T00:00:00Z" },
    { kind: "monthly", usedPercent: 25, resetsAt: "2026-12-20T00:00:00Z" },
  ] },
};

test("a Kimi account keeps its 5-hour, weekly and monthly windows, labelled and reset like the others", () => {
  const [a] = parseProbe(probe([KIMI])).accounts;
  assert.deepEqual([a.agent, a.label, a.plan, a.planType], ["kimi", "Kimi", "Advanced", "advanced"]);
  assert.deepEqual(a.usage.limits.map(limitLabel), ["5-hour", "Weekly", "Monthly"]);
  assert.equal(resetText(a.usage.limits[0], NOW), "in 2h 0m");
  assert.equal(resetText(a.usage.limits[2], NOW), monthDay(a.usage.limits[2].resetsAt));
  assert.equal(parseProbe(probe([{ ...KIMI, usage: { ok: true, limits: [] } }])).accounts[0].usage.error, "no-data");
});

test("an idle Kimi account asks to open Kimi, and keeps its last figures", () => {
  const idle = { ...KIMI, usage: { ok: false, error: "idle", message: "m", expiredAt: NOW - 60_000 } };
  const [a] = parseProbe(probe([idle])).accounts;
  assert.match(notice(a, null, NOW).text, /open Kimi to refresh$/);
  const [first] = merge([], parseProbe(probe([KIMI])).accounts, NOW - 3600_000);
  const [kept] = merge([first], [a], NOW);
  assert.deepEqual(kept.kept.usage.limits.map((l) => l.kind), ["rolling", "weekly", "monthly"]);
});

test("the Kimi logo file is Herdr's Kimi shape in one color, cropped to its bounds", () => {
  assert.equal(KIMI_LOGO, "mods/usage/kimi.svg");
  const file = readFileSync(new URL("../mods/usage/kimi.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.doesNotMatch(file, /#1783FF|#fff/i);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /viewBox="3 0 20\.77 20"/);
});

test("only a Sonnet-scoped weekly limit counts as Sonnet-only, and Codex limits are never dropped", () => {
  assert.equal(sonnetOnly({ kind: "weekly_scoped", model: "Sonnet" }), true);
  assert.equal(sonnetOnly({ kind: "weekly_scoped", model: "Fable" }), false);
  assert.equal(sonnetOnly({ kind: "weekly_all", model: null }), false);
  const codex = { agent: "codex", folder: "/c", label: "c", plan: "Pro", usage: { ok: true, limits: [{ kind: "primary", name: null, usedPercent: 1, windowSeconds: 18000, resetsAt: null }], credits: null } };
  assert.equal(parseProbe(probe([codex])).accounts[0].usage.limits.length, 1);
});

test("the Claude logo file is LobeHub's starburst alone: one square path in the text color, with no fill color", () => {
  assert.equal(CLAUDE_LOGO, "mods/usage/claude.svg");
  const file = readFileSync(new URL("../mods/usage/claude.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.match(file, /d="M4\.709 15\.955l4\.72-2\.647/);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /fill-rule="evenodd"/);
  assert.doesNotMatch(file, /#[0-9a-f]{3,6}|<rect|<title|linearGradient/i);
  assert.match(file, /viewBox="0 0 24 24"/);
  assert.equal(OPENAI_LOGO, "mods/usage/openai.svg");
});

test("the OpenCode logo file is Herdr's OpenCode shape alone, cropped to its bounds, in the text color", () => {
  assert.equal(OPENCODE_LOGO, "mods/usage/opencode.svg");
  const file = readFileSync(new URL("../mods/usage/opencode.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.match(file, /d="M16 6H8v12h8V6zm4 16H4V2h16v20z"/);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /fill-rule="evenodd"/);
  assert.match(file, /viewBox="4 2 16 20"/);
});

test("the OpenAI logo file is LobeHub's blossom alone: one path in the text color, with no square behind it", () => {
  const file = readFileSync(new URL("../mods/usage/openai.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.match(file, /d="M9\.205 8\.658v-2\.26c/);
  assert.match(file, /fill="currentColor"/);
  assert.match(file, /fill-rule="evenodd"/);
  assert.doesNotMatch(file, /#fff|<rect|linearGradient/i);
  assert.match(file, /viewBox="0 0 24 24"/);
});

test("the Anthropic logo file is LobeHub's Anthropic mark alone, cropped to its bounds, in the text color", () => {
  assert.equal(ANTHROPIC_LOGO, "mods/usage/anthropic.svg");
  const file = readFileSync(new URL("../mods/usage/anthropic.svg", import.meta.url), "utf8");
  assert.equal(file.match(/<path /g).length, 1);
  assert.match(file, /d="M13\.827 3\.52h3\.603L24 20h-3\.603l-6\.57-16\.48z/);
  assert.match(file, /fill="currentColor"/);
  assert.doesNotMatch(file, /#[0-9a-f]{3,6}|<rect|<title|linearGradient/i);
  assert.match(file, /viewBox="0 3\.52 24 16\.48"/);
});


test("model-provider plans are named by their provider, and app plans by their app", () => {
  const names = ["claude", "codex", "opencode", "cursor", "copilot", "grok", "kiro", "kimi"].map((agent) => accountName({ agent, label: "own", usage: { ok: true } }));
  assert.deepEqual(names, ["Claude", "ChatGPT", "OpenCode", "Cursor", "GitHub Copilot", "Grok", "Kiro", "Kimi"]);
  assert.equal(accountName({ agent: "gemini", label: "gem", usage: { ok: true } }), "gem");
  assert.deepEqual(["claude", "codex", "opencode", "gemini"].map((agent) => isProvider({ agent })), [true, true, false, false]);
});

test("an API-key or Console folder is named by its provider with API, Anthropic API or OpenAI API, and every other failure keeps the plan's own name", () => {
  const named = (agent, error) => accountName({ agent, label: "own", usage: { ok: false, error, message: "m" } });
  assert.deepEqual([named("claude", "api-key"), named("codex", "api-key")], ["Anthropic API", "OpenAI API"]);
  const others = ["rate-limited", "idle", "keyring-store", "keychain-locked", "no-token", "no-data", "token-rejected"];
  assert.deepEqual(others.map((e) => named("codex", e)), others.map(() => "ChatGPT"));
  assert.deepEqual(others.map((e) => named("claude", e)), others.map(() => "Claude"));
  assert.deepEqual(["cursor", "opencode", "kimi"].map((agent) => named(agent, "api-key")), ["Cursor", "OpenCode", "Kimi"]);
});

test("an account's own label shows unless it is the probe's stand-in or the plan itself", () => {
  assert.equal(ownLabel({ agent: "claude", label: "Acme Inc" }, "Max (20x)"), "Acme Inc");
  assert.equal(ownLabel({ agent: "claude", label: "Claude" }, "Max (20x)"), null);
  assert.equal(ownLabel({ agent: "codex", label: "Codex" }, null), null);
  assert.equal(ownLabel({ agent: "codex", label: "Plus" }, "Plus"), null);
  assert.equal(ownLabel({ agent: "codex", label: ".codex" }, null), ".codex");
  assert.equal(ownLabel({ agent: "opencode", label: "OpenCode Go" }, "Go"), null);
  assert.equal(ownLabel({ agent: "copilot", label: "Copilot" }, null), null);
  assert.equal(ownLabel({ agent: "copilot", label: "octo-cat" }, "Pro"), "octo-cat");
  assert.equal(ownLabel({ agent: "gemini", label: "gem" }, null), null);
});

test("the used-by line lists each app once, the provider's own app before Pi, and only for provider plans", () => {
  const code = { agent: "claude", source: null };
  const pi = { agent: "claude", source: "pi" };
  assert.equal(usedBy([code]), "used by Claude Code");
  assert.equal(usedBy([pi]), "used by Pi");
  assert.equal(usedBy([pi, code, pi, code]), "used by Claude Code · Pi");
  assert.equal(usedBy([{ agent: "codex", source: "pi" }, { agent: "codex", source: null }]), "used by Codex · Pi");
  assert.equal(usedBy([{ agent: "opencode", source: null }]), null);
  assert.equal(usedBy([]), null);
  assert.deepEqual([appOf(code), appOf(pi), appOf({ agent: "kiro" }), appOf({})], ["Claude Code", "Pi", "the Kiro CLI", "Claude Code"]);
});

test("grounded swaps a translucent theme background for the theme's surface, and keeps an opaque one", () => {
  const theme = (background) => ({ background, surface: "#0a0b0d", foreground: "#fefefe" });
  for (const background of ["#0a0b0c00", "#0a0b0c80", "#0A0B0CFE"]) {
    assert.deepEqual(grounded(theme(background)), { background: "#0a0b0d", surface: "#0a0b0d", foreground: "#fefefe" }, background);
  }
  for (const background of ["#0a0b0c", "#0a0b0cff", "#0A0B0CFF", undefined]) {
    assert.deepEqual(grounded(theme(background)), theme(background), String(background));
  }
});

test("the session is the open 5-hour window and the week the open weekly window, for every provider's limit shapes, and a window that has passed or belongs to a named model is neither", () => {
  const at = (h) => NOW + h * 3600_000;
  const claude = [
    { kind: "weekly_scoped", model: "Sonnet", usedPercent: 3, resetsAt: at(20) },
    { kind: "weekly_all", model: null, usedPercent: 86, resetsAt: at(30) },
    { kind: "session", model: null, usedPercent: 42, resetsAt: at(2) },
  ];
  assert.deepEqual(sessionAndWeek(claude, NOW), { session: claude[2], week: claude[1] });
  const codex = [
    { kind: "primary", name: "GPT-5-Codex-Spark", usedPercent: 60, windowSeconds: 18000, resetsAt: at(1) },
    { kind: "primary", name: "code_review", usedPercent: 5, windowSeconds: 604800, resetsAt: null },
    { kind: "primary", name: null, usedPercent: 12.5, windowSeconds: 18000, resetsAt: at(2) },
    { kind: "secondary", name: null, usedPercent: 91, windowSeconds: 604800, resetsAt: at(40) },
  ];
  assert.deepEqual(sessionAndWeek(codex, NOW), { session: codex[2], week: codex[3] });
  const go = [{ kind: "monthly", usedPercent: 1, resetsAt: at(99) }, { kind: "weekly", usedPercent: 64, resetsAt: at(50) }, { kind: "rolling", usedPercent: 30, resetsAt: at(2) }];
  assert.deepEqual(sessionAndWeek(go, NOW), { session: go[2], week: go[1] });
  assert.deepEqual(sessionAndWeek([{ ...claude[2], resetsAt: at(-1) }, claude[1]], NOW), { session: null, week: claude[1] });
  assert.deepEqual(sessionAndWeek([{ kind: "monthly_credits", usedPercent: 12, resetsAt: at(99) }], NOW), { session: null, week: null });
  assert.deepEqual(sessionAndWeek(undefined, NOW), { session: null, week: null });
});

test("an open session or week whose reset time is not known yet counts as the session or the week, named or unnamed", () => {
  const named = [
    { kind: "weekly_all", model: null, usedPercent: 0, resetsAt: null },
    { kind: "session", model: null, usedPercent: 0, resetsAt: null },
  ];
  assert.deepEqual(sessionAndWeek(named, NOW), { session: named[1], week: named[0] });
  const unnamed = [
    { kind: "secondary", name: null, usedPercent: 0, windowSeconds: 604800, resetsAt: null },
    { kind: "primary", name: null, usedPercent: 0, windowSeconds: 18000, resetsAt: null },
  ];
  assert.deepEqual(sessionAndWeek(unnamed, NOW), { session: unnamed[1], week: unnamed[0] });
});

test("an unnamed window of another length, or one with no length, and a week that has passed are neither the session nor the week", () => {
  const at = (h) => NOW + h * 3600_000;
  const limits = [
    { kind: "primary", name: null, usedPercent: 20, windowSeconds: 86400, resetsAt: at(3) },
    { kind: "secondary", name: null, usedPercent: 30, resetsAt: null },
    { kind: "weekly_all", model: null, usedPercent: 40, resetsAt: at(-1) },
    { kind: "secondary", name: null, usedPercent: 50, windowSeconds: 604800, resetsAt: at(-1) },
  ];
  assert.deepEqual(sessionAndWeek(limits, NOW), { session: null, week: null });
});
