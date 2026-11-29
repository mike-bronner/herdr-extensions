import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROBE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../mods/usage/probe.sh"), "utf8");
const TOKEN = "fixture-not-a-real-token-1234";
const OLD_TOKEN = "fixture-older-token-5678";
const LATER = Date.now() + 3600_000;
const NOW_S = Math.floor(Date.now() / 1000);

function jwt(claims, signature) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "RS256", typ: "JWT" })}.${part(claims)}.${signature}`;
}

const CODEX_CLAIMS = { "https://api.openai.com/auth": { chatgpt_plan_type: "plus", chatgpt_account_id: "acct-1" } };
const CODEX_TOKEN = jwt({ ...CODEX_CLAIMS, exp: NOW_S + 3600 }, "fixture-codex-access-sig");
const CODEX_ID_TOKEN = jwt({ email: "coder@example.com", ...CODEX_CLAIMS }, "fixture-codex-id-sig");
const SECRETS = [TOKEN, OLD_TOKEN, "fixture-refresh", "fixture-mcp-token", CODEX_TOKEN, CODEX_ID_TOKEN, "fixture-codex-refresh", "fixture-codex-access-sig", "fixture-codex-id-sig", "fixture-openai-key"];

function codexAuth({ access = CODEX_TOKEN, id = CODEX_ID_TOKEN, accountId = "acct-1" } = {}) {
  const tokens = { id_token: id, access_token: access, refresh_token: "fixture-codex-refresh", account_id: accountId };
  for (const key of Object.keys(tokens)) if (tokens[key] === null) delete tokens[key];
  return JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens, last_refresh: "2026-11-26T16:03:10Z" }, null, 2);
}

const WINDOW = (used, seconds, resetAt) => ({ used_percent: used, limit_window_seconds: seconds, reset_after_seconds: 100, reset_at: resetAt });

const CODEX_OK = JSON.stringify({
  user_id: "user-1",
  account_id: "acct-1",
  email: "coder@example.com",
  plan_type: "pro",
  rate_limit: { allowed: true, limit_reached: false, primary_window: WINDOW(12.5, 18000, 1798549607), secondary_window: WINDOW(40, 604800, 1798600000) },
  code_review_rate_limit: null,
  additional_rate_limits: [{ limit_name: "GPT-5-Codex-Spark", metered_feature: "codex_spark", rate_limit: { allowed: true, limit_reached: true, primary_window: WINDOW(100, 18000, null), secondary_window: null } }],
  model_usage: {},
  credits: { has_credits: true, unlimited: false, overage_limit_reached: false, balance: "12.50", approx_local_messages: null, approx_cloud_messages: null },
  spend_control: { reached: false, individual_limit: null },
  rate_limit_reached_type: null,
});

const STUBS = {
  security: `#!/bin/sh
printf '%s\\n' "$*" >> "$STUB_DIR/security-calls"
[ -f "$STUB_DIR/security-exit" ] && exit "$(cat "$STUB_DIR/security-exit")"
svc=
while [ $# -gt 0 ]; do [ "$1" = -s ] && svc=$2; shift; done
[ -f "$STUB_DIR/keychain/$svc" ] || exit 44
cat "$STUB_DIR/keychain/$svc"
echo
`,
  curl: `#!/bin/sh
case "$*" in *chatgpt.com*) s=codex ;; *) s=curl ;; esac
printf '%s\\n' "$*" >> "$STUB_DIR/$s-args"
cat >> "$STUB_DIR/$s-stdin"
if [ -f "$STUB_DIR/$s-exit" ]; then
  echo "curl: (6) Could not resolve host: api.example.com" >&2
  exit "$(cat "$STUB_DIR/$s-exit")"
fi
[ -f "$STUB_DIR/$s-connect" ] && printf 'HTTP/1.1 200 Connection established\\r\\n\\r\\n'
if [ ! -f "$STUB_DIR/$s-nostatus" ]; then
  printf 'HTTP/2 %s\\r\\ncontent-type: application/json\\r\\n' "$(cat "$STUB_DIR/$s-code")"
  [ -f "$STUB_DIR/$s-headers" ] && cat "$STUB_DIR/$s-headers"
  printf '\\r\\n'
fi
cat "$STUB_DIR/$s-body"
`,
  uname: `#!/bin/sh
case $1 in -n) echo testhost ;; *) cat "$STUB_DIR/os" ;; esac
`,
};

const SPEND = {
  used: { amount_minor: 1250, currency: "USD", exponent: 2 },
  limit: { amount_minor: 30000, currency: "USD", exponent: 2 },
  percent: 4,
  severity: "normal",
  enabled: true,
  disabled_reason: null,
  balance: null,
  auto_reload: { enabled: true },
  can_purchase_credits: true,
};

const EXTRA = { is_enabled: true, monthly_limit: 30000, used_credits: 1250, utilization: 4, currency: "USD", decimal_places: 2, disabled_reason: null, user_disabled: false, spend_limit_reached: false };

const LIMITS = [
  { kind: "session", group: "session", percent: 42.5, severity: "normal", resets_at: "2026-11-29T15:00:00.123+00:00", scope: null, is_active: true },
  { kind: "weekly_all", group: "weekly", percent: 86, severity: "warning", resets_at: "2026-12-02T09:00:00.247204+00:00", scope: null, is_active: true },
  { kind: "weekly_scoped", group: "weekly", percent: 3, resets_at: null, scope: { model: { id: null, display_name: "Sonnet" }, surface: null } },
];

const USAGE_OK = JSON.stringify({ five_hour: null, seven_day: { utilization: 86 }, extra_usage: EXTRA, limits: LIMITS, spend: SPEND });

function sha8(path) {
  return createHash("sha256").update(path).digest("hex").slice(0, 8);
}

function credential(token, { expiresAt = LATER, subscriptionType = "max", rateLimitTier = "default_claude_max_20x" } = {}) {
  const oauth = { accessToken: token, refreshToken: "fixture-refresh", expiresAt, scopes: ["user:inference"], subscriptionType, rateLimitTier };
  for (const key of Object.keys(oauth)) if (oauth[key] === null) delete oauth[key];
  return JSON.stringify({
    claudeAiOauth: oauth,
    mcpOAuth: { s: { accessToken: "fixture-mcp-token" } },
  });
}

function login(email = "pat@example.com", organizationName = "Acme Inc") {
  return JSON.stringify({ oauthAccount: { accountUuid: "u", emailAddress: email, organizationName } }, null, 2);
}

function machine({ os = "Darwin", body = USAGE_OK, code = "200", headers, codexBody = CODEX_OK, codexCode = "200", codexHeaders } = {}) {
  const root = mkdtempSync(join(tmpdir(), "usage-probe-"));
  const home = join(root, "home");
  const stub = join(root, "stub");
  const bin = join(root, "bin");
  for (const d of [home, join(stub, "keychain"), bin]) mkdirSync(d, { recursive: true });
  for (const [name, text] of Object.entries(STUBS)) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  writeFileSync(join(stub, "os"), os);
  writeFileSync(join(stub, "curl-body"), body);
  writeFileSync(join(stub, "curl-code"), code);
  if (headers) writeFileSync(join(stub, "curl-headers"), headers);
  writeFileSync(join(stub, "codex-body"), codexBody);
  writeFileSync(join(stub, "codex-code"), codexCode);
  if (codexHeaders) writeFileSync(join(stub, "codex-headers"), codexHeaders);
  const m = {
    home,
    stub,
    codex(name = ".codex", files = { "auth.json": codexAuth() }, parent = home) {
      const dir = join(parent, name);
      mkdirSync(dir, { recursive: true });
      for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
      return dir;
    },
    account(name, meta = login()) {
      const dir = join(home, name);
      mkdirSync(dir, { recursive: true });
      if (meta !== null) writeFileSync(join(dir, ".claude.json"), meta);
      return dir;
    },
    keychain(dir, value, service = `Claude Code-credentials-${sha8(dir)}`) {
      writeFileSync(join(stub, "keychain", service), value);
    },
    flag(name) {
      writeFileSync(join(stub, name), "");
    },
    clock(month, { gnuOffset, noBsd = false } = {}) {
      writeFileSync(join(stub, "month"), month);
      if (gnuOffset !== undefined) writeFileSync(join(stub, "date-gnu"), gnuOffset);
      if (noBsd || gnuOffset !== undefined) m.flag("date-no-j");
      writeFileSync(join(bin, "date"), `#!/bin/sh
case "$1" in
  +%Y-%m) cat "$STUB_DIR/month"; exit 0 ;;
  -j) [ -f "$STUB_DIR/date-no-j" ] && exit 1 ;;
  -d) [ -f "$STUB_DIR/date-gnu" ] || exit 1; cat "$STUB_DIR/date-gnu"; exit 0 ;;
esac
exec /bin/date "$@"
`);
      chmodSync(join(bin, "date"), 0o755);
    },
    pathWithoutCurl() {
      const tools = join(root, "tools");
      mkdirSync(tools);
      for (const tool of ["awk", "base64", "cat", "cut", "date", "grep", "head", "id", "sed", "shasum", "tail", "tr", "xxd"]) {
        symlinkSync(["/usr/bin", "/bin"].map((d) => join(d, tool)).find(existsSync), join(tools, tool));
      }
      rmSync(join(bin, "curl"));
      return `${bin}:${tools}`;
    },
    read(name) {
      const p = join(stub, name);
      return existsSync(p) ? readFileSync(p, "utf8") : "";
    },
    run({ shell = "/bin/sh", env = {} } = {}) {
      const r = spawnSync(shell, ["-c", PROBE, "probe"], {
        env: { HOME: home, USER: "tester", PATH: `${bin}:/usr/bin:/bin`, STUB_DIR: stub, ...env },
        encoding: "utf8",
      });
      for (const secret of SECRETS) {
        assert.ok(!r.stdout.includes(secret), "the result never carries a token");
        assert.ok(!r.stderr.includes(secret), "stderr never carries a token");
        assert.ok(!m.read("curl-args").includes(secret), "curl's arguments never carry a token");
        assert.ok(!m.read("codex-args").includes(secret), "curl's arguments never carry a Codex token");
        assert.ok(!m.read("security-calls").includes(secret), "security's arguments never carry a token");
      }
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    },
  };
  return m;
}

function byName(result, name) {
  return result.accounts.find((a) => a.name === name);
}

function usageOf(m, name = ".claude-a") {
  return byName(m.run(), name).usage;
}

function signedIn(options) {
  const m = machine(options);
  const dir = m.account(".claude-a");
  m.keychain(dir, credential(TOKEN));
  return m;
}

test("every signed-in Claude config folder is an account, and look-alike folders are not", () => {
  const m = machine();
  m.account(".claude");
  m.account(".claude-work");
  mkdirSync(join(m.home, ".claude-workbench", "bin"), { recursive: true });
  m.account(".claude-memory-cache", null);
  m.account(".claude-nologin", JSON.stringify({ projects: {} }));
  writeFileSync(join(m.home, ".claude-file"), "");
  const r = m.run();
  assert.deepEqual(r.accounts.map((a) => a.name), [".claude", ".claude-work"]);
  assert.deepEqual(r.accounts.map((a) => a.agent), ["claude", "claude"]);
  assert.equal(byName(r, ".claude").folder, join(m.home, ".claude"));
  assert.deepEqual(r.machine, { host: "testhost", os: "Darwin" });
});

test("a machine with no signed-in Claude folders reports an empty account list", () => {
  assert.deepEqual(machine().run().accounts, []);
});

test("a CLAUDE_CONFIG_DIR folder outside the home folder is an account too", () => {
  const m = machine();
  const dir = join(dirname(m.home), "elsewhere");
  mkdirSync(dir);
  writeFileSync(join(dir, ".claude.json"), login());
  assert.deepEqual(m.run({ env: { CLAUDE_CONFIG_DIR: `${dir}/` } }).accounts.map((a) => a.folder), [dir]);
});

test("the label is a real organization's name, else the email's local part", () => {
  const m = machine();
  m.account(".claude-team", login("lee@example.com", "Globex LLC"));
  m.account(".claude-personal", login("sam@example.com", "sam@example.com's Organization"));
  m.account(".claude-noorg", JSON.stringify({ oauthAccount: { emailAddress: "solo@example.com" } }));
  const r = m.run();
  assert.equal(byName(r, ".claude-team").label, "Globex LLC");
  assert.equal(byName(r, ".claude-personal").label, "sam");
  assert.equal(byName(r, ".claude-personal").organization, "sam@example.com's Organization");
  assert.equal(byName(r, ".claude-noorg").label, "solo");
  assert.equal(byName(r, ".claude-noorg").organization, null);
});

test("the email and organization come from the oauthAccount object, escapes and nesting included", () => {
  const m = machine();
  m.account(".claude-a", JSON.stringify({ projects: { "/x": { emailAddress: "decoy@example.com" } }, oauthAccount: { accountUuid: "a", emailAddress: "pat@example.com", ccOnboardingFlags: { x: true }, organizationName: 'Org "Quoted" \\ Ltd' } }, null, 2));
  const a = byName(m.run(), ".claude-a");
  assert.equal(a.email, "pat@example.com");
  assert.equal(a.organization, 'Org "Quoted" \\ Ltd');
});

test("the default folder falls back to the home folder's .claude.json for its sign-in", () => {
  const m = machine();
  m.account(".claude", null);
  writeFileSync(join(m.home, ".claude.json"), login("home@example.com", "Home Org"));
  assert.equal(byName(m.run(), ".claude").email, "home@example.com");
});

test("limits, per-model weekly limits, usage credits and the plan come from one usage request", () => {
  const m = signedIn();
  const a = byName(m.run(), ".claude-a");
  assert.equal(a.plan, "Max");
  assert.deepEqual(a.usage, {
    ok: true,
    limits: [
      { kind: "session", model: null, usedPercent: 42.5, resetsAt: "2026-11-29T15:00:00.123+00:00", severity: "normal", active: true },
      { kind: "weekly_all", model: null, usedPercent: 86, resetsAt: "2026-12-02T09:00:00.247204+00:00", severity: "warning", active: true },
      { kind: "weekly_scoped", model: "Sonnet", usedPercent: 3, resetsAt: null, severity: "normal", active: false },
    ],
    credits: {
      enabled: true,
      capped: false,
      usedPercent: 4,
      used: { amountMinor: 1250, currency: "USD", exponent: 2 },
      limit: { amountMinor: 30000, currency: "USD", exponent: 2 },
      balance: null,
      autoReload: true,
      canPurchase: true,
      disabledReason: null,
      severity: "normal",
      resetsAt: nextLocalMonthStart(),
    },
  });
});

function nextLocalMonthStart() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  const off = -start.getTimezoneOffset();
  const pad = (n) => String(n).padStart(2, "0");
  return `${start.getFullYear()}-${pad(start.getMonth() + 1)}-01T00:00:00${off < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

function creditsOf(month, { tz = "UTC", spend, extra = EXTRA, plan = "max", ...clock } = {}) {
  const m = machine({ body: JSON.stringify({ limits: [], ...(spend && { spend }), extra_usage: extra }) });
  m.keychain(m.account(".claude-a"), credential(TOKEN, { subscriptionType: plan }));
  m.clock(month, clock);
  return byName(m.run({ env: { TZ: tz } }), ".claude-a").usage.credits;
}

function creditsReset(month, options) {
  return creditsOf(month, options).resetsAt;
}

const OFF = { ...EXTRA, is_enabled: false };

test("enabled credits reset at midnight on the first of the next month, in the probed machine's zone", () => {
  assert.equal(creditsReset("2026-11", { tz: "Asia/Kolkata" }), "2026-12-01T00:00:00+05:30");
  assert.equal(creditsReset("2026-12", { tz: "Asia/Kolkata" }), "2027-01-01T00:00:00+05:30");
  assert.equal(creditsReset("2026-01", { tz: "UTC" }), "2026-02-01T00:00:00+00:00");
});

test("the credits reset offset is the zone's offset on the reset day, not today's", () => {
  assert.equal(creditsReset("2026-03", { tz: "America/New_York" }), "2026-04-01T00:00:00-04:00");
  assert.equal(creditsReset("2026-11", { tz: "America/New_York" }), "2026-12-01T00:00:00-05:00");
});

test("the credits reset falls back to GNU date when BSD date cannot parse the day", () => {
  assert.equal(creditsReset("2026-05", { gnuOffset: "+0100" }), "2026-06-01T00:00:00+01:00");
});

test("the credits reset is null when the machine cannot give a readable month or offset", () => {
  assert.equal(creditsReset("2026-05", { noBsd: true }), null);
  assert.equal(creditsReset("2026-05", { gnuOffset: "CET" }), null);
  assert.equal(creditsReset("May 2026"), null);
});

test("enabled credits without a monthly limit have no reset, as /usage shows Unlimited with no date", () => {
  const credits = creditsOf("2026-11", { extra: { ...EXTRA, monthly_limit: null } });
  assert.equal(credits.limit, null);
  assert.equal(credits.resetsAt, null);
  assert.equal(creditsReset("2026-11"), "2026-12-01T00:00:00+00:00");
});

test("extra_usage alone, with no spend object, gives the credits and their reset", () => {
  assert.deepEqual(creditsOf("2026-11"), {
    enabled: true,
    capped: false,
    usedPercent: 4,
    used: { amountMinor: 1250, currency: "USD", exponent: 2 },
    limit: { amountMinor: 30000, currency: "USD", exponent: 2 },
    balance: null,
    autoReload: null,
    canPurchase: false,
    disabledReason: null,
    severity: null,
    resetsAt: "2026-12-01T00:00:00+00:00",
  });
});

test("disabled credits have no reset unless their monthly spend cap was reached with a limit", () => {
  assert.equal(creditsReset("2026-11", { extra: { ...OFF, disabled_reason: "out_of_credits" } }), null);
  assert.equal(creditsReset("2026-11", { extra: { ...OFF, disabled_reason: "org_spend_cap_reached" } }), "2026-12-01T00:00:00+00:00");
  assert.equal(creditsReset("2026-11", { extra: { ...OFF, spend_limit_reached: true } }), "2026-12-01T00:00:00+00:00");
  assert.equal(creditsReset("2026-11", { extra: { ...OFF, monthly_limit: null, disabled_reason: "org_spend_cap_reached" } }), null);
  assert.equal(creditsReset("2026-11", { extra: { ...OFF, monthly_limit: 0, spend_limit_reached: true } }), null);
  assert.equal(creditsReset("2026-11", { extra: { ...OFF, spend_limit_reached: "yes" } }), null);
});

test("a capped account reads as capped and keeps its bar, as /usage shows the spend limit line", () => {
  const credits = creditsOf("2026-11", { extra: { ...OFF, disabled_reason: "org_spend_cap_reached", used_credits: 30000, utilization: null } });
  assert.equal(credits.enabled, false);
  assert.equal(credits.capped, true);
  assert.equal(credits.usedPercent, 100);
  assert.equal(credits.disabledReason, "org_spend_cap_reached");
});

test("enabled spend with disabled extra_usage and no cap shows credits as off, as /usage does", () => {
  assert.deepEqual(creditsOf("2026-11", { spend: SPEND, extra: OFF }), {
    enabled: false,
    capped: false,
    usedPercent: 0,
    used: null,
    limit: { amountMinor: 30000, currency: "USD", exponent: 2 },
    balance: null,
    autoReload: true,
    canPurchase: true,
    disabledReason: null,
    severity: "normal",
    resetsAt: null,
  });
});

test("a computed credits percent holds between 0 and 100, and a zero limit reads as full", () => {
  const pct = (monthly_limit, used_credits) => creditsOf("2026-11", { extra: { ...EXTRA, utilization: null, monthly_limit, used_credits } }).usedPercent;
  assert.equal(pct(30000, 40000), 100);
  assert.equal(pct(30000, -5), 0);
  assert.equal(pct(0, 10), 100);
});

test("the credits limit and amounts come from extra_usage, never from spend", () => {
  const credits = creditsOf("2026-11", { spend: SPEND, extra: { ...EXTRA, monthly_limit: 25000, used_credits: 500, utilization: null, currency: "EUR" } });
  assert.deepEqual(credits.limit, { amountMinor: 25000, currency: "EUR", exponent: 2 });
  assert.deepEqual(credits.used, { amountMinor: 500, currency: "EUR", exponent: 2 });
  assert.equal(credits.usedPercent, 2);
});

test("an extra_usage limit with no currency or decimal places reads as US cents, as Claude Code defaults", () => {
  for (const extra of [{ ...EXTRA, currency: null }, { ...EXTRA, currency: undefined, decimal_places: undefined }]) {
    assert.deepEqual(creditsOf("2026-11", { extra }).limit, { amountMinor: 30000, currency: "USD", exponent: 2 });
  }
  assert.deepEqual(creditsOf("2026-11", { extra: { ...EXTRA, currency: "JPY", decimal_places: 0 } }).limit, { amountMinor: 30000, currency: "JPY", exponent: 0 });
});

for (const [what, extra] of [
  ["a text monthly limit", { ...EXTRA, monthly_limit: "250" }],
  ["a numeric currency", { ...EXTRA, currency: 840 }],
  ["text decimal places", { ...EXTRA, decimal_places: "2" }],
  ["no is_enabled flag", { ...EXTRA, is_enabled: undefined }],
]) {
  test(`an extra_usage object with ${what} is a bad response`, () => {
    assert.equal(usageOf(signedIn({ body: JSON.stringify({ limits: [], extra_usage: extra }) })).error, "bad-response");
  });
}

test("an extra_usage value that is not an object is a bad response", () => {
  assert.equal(usageOf(signedIn({ body: '{"limits":[],"extra_usage":true}' })).error, "bad-response");
});

for (const [plan, unlimited, off, capped] of [
  ["max", true, true, true],
  ["pro", true, true, true],
  ["team", false, false, false],
  ["enterprise", false, false, false],
]) {
  test(`credits on a ${plan} sign-in follow /usage's ${plan} rules`, () => {
    const noLimit = creditsOf("2026-11", { plan, extra: { ...EXTRA, monthly_limit: null, used_credits: null } });
    assert.equal(noLimit === null, !unlimited);
    assert.equal(creditsOf("2026-11", { plan, extra: { ...EXTRA, monthly_limit: null } }).used.amountMinor, 1250);
    assert.equal(creditsOf("2026-11", { plan, extra: OFF }) === null, !off);
    const cap = creditsOf("2026-11", { plan, extra: { ...OFF, spend_limit_reached: true } });
    assert.equal(cap === null, !capped);
    if (capped) assert.equal(cap.capped, true);
    assert.equal(creditsReset("2026-11", { plan }), "2026-12-01T00:00:00+00:00");
  });
}

for (const plan of ["free", null]) {
  test(`a ${plan} sign-in shows no credits, as /usage shows none`, () => {
    assert.equal(creditsOf("2026-11", { plan }), null);
  });
}

test("credits with a limit but no used amount are not shown, as /usage shows none", () => {
  assert.equal(creditsOf("2026-11", { extra: { ...EXTRA, used_credits: null } }), null);
});

test("the token goes to curl on its input, with the headers Claude Code sends", () => {
  const m = signedIn();
  m.run();
  assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
  const args = m.read("curl-args");
  assert.match(args, /-H @-/);
  assert.match(args, /anthropic-version: 2023-06-01/);
  assert.match(args, /anthropic-beta: oauth-2025-04-20/);
  assert.match(args, /https:\/\/api\.anthropic\.com\/api\/oauth\/usage/);
});

test("credits are null when the answer has no extra_usage object or a null one, even with a spend object", () => {
  for (const body of [{ limits: [] }, { limits: [], extra_usage: null }, { limits: [], spend: SPEND }, { limits: [], spend: null, extra_usage: null }]) {
    assert.deepEqual(usageOf(signedIn({ body: JSON.stringify(body) })), { ok: true, limits: [], credits: null });
  }
});

test("an auto_reload flag given as a plain boolean reads the same, and anything else is unknown", () => {
  const reload = (value) => usageOf(signedIn({ body: JSON.stringify({ limits: [], extra_usage: EXTRA, spend: { ...SPEND, auto_reload: value } }) })).credits.autoReload;
  assert.equal(reload(false), false);
  assert.equal(reload(null), null);
  assert.equal(reload("yes"), null);
});

for (const [subscriptionType, rateLimitTier, plan] of [
  ["team", "default_claude_team_5x", "Team"],
  ["enterprise", "default_claude_enterprise", "Enterprise"],
  ["pro", "default_claude_pro", "Pro"],
  ["max", null, "Max"],
  ["free", null, "API"],
  [null, "default_claude_max_20x", "API"],
]) {
  test(`the plan reads ${plan} for ${subscriptionType}/${rateLimitTier}`, () => {
    const m = machine();
    const dir = m.account(".claude-a");
    m.keychain(dir, credential(TOKEN, { subscriptionType, rateLimitTier }));
    const a = byName(m.run(), ".claude-a");
    assert.equal(a.plan, plan);
    assert.equal(a.planType, subscriptionType);
  });
}

test("planType is the raw sign-in type in lower case, even when a stored plan name hides it", () => {
  assert.equal(planTypeOf("Ultra", { subscriptionType: "max" }), "max");
  assert.equal(planTypeOf("", { subscriptionType: "Team" }), "team");
  assert.equal(planTypeOf("Ultra", { subscriptionType: null }), null);
});

function planTypeOf(planDisplayName, options) {
  const m = machine();
  const dir = m.account(".claude-a", JSON.stringify({ oauthAccount: { accountUuid: "u", emailAddress: "pat@example.com", planDisplayName } }, null, 2));
  m.keychain(dir, credential(TOKEN, options));
  return byName(m.run(), ".claude-a").planType;
}

test("a row with no token found has a null planType", () => {
  const m = machine();
  m.account(".claude-a");
  assert.equal(byName(m.run(), ".claude-a").planType, null);
});

test("the default folder reads the plain keychain name first and stops at a live token", () => {
  const m = machine();
  const dir = m.account(".claude");
  m.keychain(dir, credential(TOKEN), "Claude Code-credentials");
  m.keychain(dir, credential(OLD_TOKEN));
  m.run();
  assert.equal(m.read("security-calls"), "find-generic-password -a tester -s Claude Code-credentials -w\n");
  assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
});

test("an expired plain entry gives way to a live hashed one, as when CLAUDE_CONFIG_DIR is set", () => {
  const m = machine();
  const dir = m.account(".claude");
  m.keychain(dir, credential(OLD_TOKEN, { expiresAt: Date.now() - 1000 }), "Claude Code-credentials");
  m.keychain(dir, credential(TOKEN, { subscriptionType: "team", rateLimitTier: "x_5x" }));
  const a = byName(m.run(), ".claude");
  assert.equal(a.usage.ok, true);
  assert.equal(a.plan, "Team");
  assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
});

test("when every entry has expired the freshest one says the account is idle, and nothing is sent", () => {
  const m = machine();
  const dir = m.account(".claude");
  const fresher = Date.now() - 1000;
  m.keychain(dir, credential(OLD_TOKEN, { expiresAt: Date.now() - 9000 }), "Claude Code-credentials");
  m.keychain(dir, credential(TOKEN, { expiresAt: fresher }));
  const a = byName(m.run(), ".claude");
  assert.equal(a.usage.ok, false);
  assert.equal(a.usage.error, "idle");
  assert.equal(a.usage.expiredAt, fresher);
  assert.match(a.usage.message, /refreshes it on next use/);
  assert.equal(a.plan, "Max");
  assert.equal(m.read("curl-args"), "");
});

test("a signed-out entry with an empty token is passed over", () => {
  const m = machine();
  const dir = m.account(".claude");
  m.keychain(dir, credential(""), "Claude Code-credentials");
  m.keychain(dir, credential(TOKEN));
  assert.equal(byName(m.run(), ".claude").usage.ok, true);
});

test("a keychain entry that security prints as hex is decoded", () => {
  const m = machine();
  const dir = m.account(".claude-a");
  m.keychain(dir, Buffer.from(credential(TOKEN)).toString("hex"));
  assert.equal(usageOf(m).ok, true);
  assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
});

test("a stored sign-in without the claudeAiOauth object is reported as unreadable", () => {
  const m = machine();
  const dir = m.account(".claude-a");
  m.keychain(dir, '{"somethingElse":{}}');
  assert.equal(usageOf(m).error, "credentials-unreadable");
});

test("on Linux the token comes from the folder's .credentials.json and the keychain is not asked", () => {
  const m = machine({ os: "Linux" });
  const dir = m.account(".claude-a");
  writeFileSync(join(dir, ".credentials.json"), credential(TOKEN));
  assert.equal(usageOf(m).ok, true);
  assert.equal(m.read("security-calls"), "");
  assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
});

test("on macOS a folder with no keychain entry falls back to its .credentials.json", () => {
  const m = machine();
  const dir = m.account(".claude-a");
  writeFileSync(join(dir, ".credentials.json"), credential(TOKEN));
  assert.equal(usageOf(m).ok, true);
  assert.equal(m.read("security-calls").split("\n").filter(Boolean).length, 1);
});

test("a locked keychain is reported as locked, not as a missing sign-in", () => {
  const m = machine();
  m.account(".claude-a");
  writeFileSync(join(m.stub, "security-exit"), "36");
  const usage = usageOf(m);
  assert.equal(usage.error, "keychain-locked");
  assert.match(usage.message, /locked/);
  assert.equal(m.read("curl-args"), "");
});

test("each account fails on its own with a stated reason while the others still report", () => {
  const m = machine();
  const good = m.account(".claude-good");
  m.account(".claude-none");
  const expired = m.account(".claude-expired");
  m.keychain(good, credential(TOKEN));
  m.keychain(expired, credential(OLD_TOKEN, { expiresAt: Date.now() - 1000 }));
  const r = m.run();
  assert.equal(byName(r, ".claude-good").usage.ok, true);
  assert.equal(byName(r, ".claude-none").usage.error, "no-token");
  assert.equal(byName(r, ".claude-none").plan, null);
  assert.equal(byName(r, ".claude-expired").usage.error, "idle");
  assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
});

for (const [label, code, body, error] of [
  ["an expired-token 401", "401", '{"type":"error","error":{"type":"authentication_error","message":"OAuth access token has expired."}}', "idle"],
  ["any other 401", "401", '{"type":"error","error":{"message":"Invalid bearer token"}}', "token-rejected"],
  ["a 403", "403", "{}", "token-rejected"],
  ["a 500", "500", "oops", "http-error"],
  ["a 200 that is not JSON", "200", "<html>", "bad-response"],
  ["a 200 with trailing text", "200", '{"limits":[]} extra', "bad-response"],
  ["a 200 without a limits list", "200", '{"five_hour":null}', "bad-response"],
  ["a 200 with a non-numeric percent", "200", '{"limits":[{"kind":"session","percent":"high"}]}', "bad-response"],
  ["a 200 with an unreadable reset time", "200", '{"limits":[{"kind":"session","percent":1,"resets_at":"soon"}]}', "bad-response"],
  ["a 200 with a bad string escape", "200", '{"limits":[{"kind":"se\\qssion","percent":1}]}', "bad-response"],
  ["a 200 whose spend has no enabled flag", "200", '{"limits":[],"spend":{"percent":1}}', "bad-response"],
  ["a 200 whose spend has a half-filled amount", "200", '{"limits":[],"spend":{"enabled":true,"used":{"amount_minor":1}}}', "bad-response"],
]) {
  test(`${label} from the usage endpoint becomes ${error}`, () => {
    const usage = usageOf(signedIn({ code, body }));
    assert.equal(usage.ok, false);
    assert.equal(usage.error, error);
    assert.equal(typeof usage.message, "string");
  });
}

test("a 429 is rate-limited, with the server's positive Retry-After in seconds", () => {
  assert.equal(usageOf(signedIn({ code: "429", body: "{}", headers: "retry-after: 30\r\n" })).retryAfter, 30);
  assert.equal(usageOf(signedIn({ code: "429", body: "{}", headers: "retry-after: 0\r\n" })).retryAfter, null);
  const usage = usageOf(signedIn({ code: "429", body: "{}" }));
  assert.equal(usage.error, "rate-limited");
  assert.equal(usage.retryAfter, null);
});

test("a network failure is stated with curl's reason", () => {
  const m = signedIn();
  writeFileSync(join(m.stub, "curl-exit"), "6");
  const usage = usageOf(m);
  assert.equal(usage.error, "network");
  assert.match(usage.message, /Could not resolve host/);
});

test("the probe runs the same under dash", { skip: !existsSync("/bin/dash") }, () => {
  const m = signedIn();
  const a = byName(m.run({ shell: "/bin/dash" }), ".claude-a");
  assert.equal(a.usage.ok, true);
  assert.equal(a.plan, "Max");
});

test("behind an HTTPS proxy the CONNECT block is skipped and the real answer is read", () => {
  const ok = signedIn();
  ok.flag("curl-connect");
  assert.equal(usageOf(ok).ok, true);
  assert.match(ok.read("curl-args"), /--suppress-connect-headers/);
  const rejected = signedIn({ code: "401", body: '{"error":{"message":"Invalid bearer token"}}' });
  rejected.flag("curl-connect");
  assert.equal(usageOf(rejected).error, "token-rejected");
  const limited = signedIn({ code: "429", body: "{}", headers: "retry-after: 45\r\n" });
  limited.flag("curl-connect");
  assert.deepEqual([usageOf(limited).error, usageOf(limited).retryAfter], ["rate-limited", 45]);
});

test("an answer with no status line is a bad response", () => {
  const m = signedIn();
  m.flag("curl-nostatus");
  assert.equal(usageOf(m).error, "bad-response");
});

test("a pretty-printed answer reads the same as a one-line one", () => {
  const pretty = usageOf(signedIn({ body: JSON.stringify(JSON.parse(USAGE_OK), null, 2) }));
  assert.equal(pretty.ok, true);
  assert.deepEqual(pretty, usageOf(signedIn()));
});

for (const [label, stored] of [
  ["a null expiresAt", JSON.stringify({ claudeAiOauth: { accessToken: TOKEN, expiresAt: null, subscriptionType: "max" } })],
  ["no expiresAt at all", credential(TOKEN, { expiresAt: null })],
]) {
  test(`a credential with ${label} is treated as live and sent`, () => {
    const m = machine();
    const dir = m.account(".claude-a");
    m.keychain(dir, stored);
    assert.equal(usageOf(m).ok, true);
    assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
  });
}

test("when the fresher expired entry is the plain one, its expiry is the one reported", () => {
  const m = machine();
  const dir = m.account(".claude");
  const fresher = Date.now() - 1000;
  m.keychain(dir, credential(TOKEN, { expiresAt: fresher }), "Claude Code-credentials");
  m.keychain(dir, credential(OLD_TOKEN, { expiresAt: Date.now() - 9000 }));
  const usage = byName(m.run(), ".claude").usage;
  assert.equal(usage.error, "idle");
  assert.equal(usage.expiredAt, fresher);
});

test("a machine without curl says so on the row", () => {
  const m = signedIn();
  const usage = byName(m.run({ env: { PATH: m.pathWithoutCurl() } }), ".claude-a").usage;
  assert.equal(usage.error, "no-curl");
});

for (const spend of ['"spend":"on"', '"spend":[1]']) {
  test(`a spend value that is not an object (${spend}) is a bad response`, () => {
    assert.equal(usageOf(signedIn({ body: `{"limits":[],${spend}}` })).error, "bad-response");
  });
}

test("disabled credits keep their balance and reason", () => {
  const body = JSON.stringify({ limits: [], spend: { enabled: false, percent: 0, used: null, limit: null, balance: { amount_minor: 500, currency: "EUR", exponent: 2 }, disabled_reason: "out_of_credits", severity: "critical", auto_reload: null, can_purchase_credits: false }, extra_usage: { is_enabled: false, monthly_limit: null, used_credits: null, currency: "EUR", disabled_reason: "out_of_credits" } });
  assert.deepEqual(usageOf(signedIn({ body })).credits, {
    enabled: false,
    capped: false,
    usedPercent: 0,
    used: null,
    limit: null,
    balance: { amountMinor: 500, currency: "EUR", exponent: 2 },
    autoReload: null,
    canPurchase: false,
    disabledReason: "out_of_credits",
    severity: "critical",
    resetsAt: null,
  });
});

for (const name of [".claude", ".claude-x"]) {
  test(`CLAUDE_CONFIG_DIR set to the home folder's ${name} gives one row, not two`, () => {
    const m = machine();
    const dir = m.account(name);
    assert.deepEqual(m.run({ env: { CLAUDE_CONFIG_DIR: dir } }).accounts.map((a) => a.folder), [dir]);
  });
}

test("a default folder whose own .claude.json has no sign-in uses the one in the home folder", () => {
  const m = machine();
  m.account(".claude", JSON.stringify({ projects: {} }));
  writeFileSync(join(m.home, ".claude.json"), login("home@example.com", "Home Org"));
  assert.equal(byName(m.run(), ".claude").email, "home@example.com");
});

function displayed(planDisplayName, options) {
  const m = machine();
  const dir = m.account(".claude-a", JSON.stringify({ oauthAccount: { accountUuid: "u", emailAddress: "pat@example.com", organizationName: "Acme Inc", planDisplayName } }, null, 2));
  m.keychain(dir, credential(TOKEN, options));
  return byName(m.run(), ".claude-a").plan;
}

for (const [name, plan] of [
  ["Ultra", "Ultra"],
  ["Max 20x+", "Max 20x+"],
  ["Pro 4.5-x", "Pro 4.5-x"],
  ["A", "A"],
  [`A${"b".repeat(38)}C`, `A${"b".repeat(38)}C`],
  [`A${"b".repeat(39)}C`, "Max"],
  ["Ultra!", "Max"],
  [" Ultra", "Max"],
  ["Ultra-", "Max"],
  ["Ültra", "Max"],
  ["", "Max"],
]) {
  test(`a stored plan name of ${JSON.stringify(name)} reads ${plan}, as Claude Code shows it`, () => {
    assert.equal(displayed(name), plan);
  });
}

test("the stored plan name overrides the team plan and its tier", () => {
  assert.equal(displayed("Ultra", { subscriptionType: "team", rateLimitTier: "default_claude_max_5x" }), "Ultra");
});

test("a sign-in with no plan type shows API and ignores the stored plan name, as Claude Code does", () => {
  assert.equal(displayed("Ultra", { subscriptionType: null }), "API");
});

test("an expired sign-in with no plan type shows API and reads as idle", () => {
  const m = machine();
  m.keychain(m.account(".claude-a"), credential(TOKEN, { subscriptionType: null, expiresAt: Date.now() - 1000 }));
  const a = byName(m.run(), ".claude-a");
  assert.equal(a.plan, "API");
  assert.equal(a.usage.error, "idle");
});

test("a row with no usable token shows no plan", () => {
  const m = machine();
  m.account(".claude-locked");
  writeFileSync(join(m.stub, "security-exit"), "36");
  const locked = byName(m.run(), ".claude-locked");
  assert.equal(locked.usage.error, "keychain-locked");
  assert.equal(locked.plan, null);
});

test("a plan name outside the oauthAccount object is not used", () => {
  const m = machine();
  const dir = m.account(".claude-a", JSON.stringify({ planDisplayName: "Decoy", oauthAccount: { accountUuid: "u", emailAddress: "pat@example.com" } }, null, 2));
  m.keychain(dir, credential(TOKEN));
  assert.equal(byName(m.run(), ".claude-a").plan, "Max");
});

test("the default folder takes its plan name from the home folder's .claude.json", () => {
  const m = machine();
  m.account(".claude", null);
  writeFileSync(join(m.home, ".claude.json"), JSON.stringify({ oauthAccount: { emailAddress: "home@example.com", planDisplayName: "Ultra" } }, null, 2));
  m.keychain(join(m.home, ".claude"), credential(TOKEN), "Claude Code-credentials");
  assert.equal(byName(m.run(), ".claude").plan, "Ultra");
});

function iso(seconds) {
  return new Date(seconds * 1000).toISOString().replace(".000Z", "Z");
}

function codexOf(m, name = ".codex", options) {
  return byName(m.run(options), name);
}

function codexSignedIn(options) {
  const m = machine(options);
  m.codex();
  return m;
}

test("every Codex home folder is a codex account, and look-alike folders are not", () => {
  const m = machine();
  m.account(".claude");
  m.codex();
  m.codex(".codex-work", { "config.toml": "model = \"o3\"\n" });
  m.codex(".codex-fresh", { "version.json": "{}" });
  mkdirSync(join(m.home, ".codex-empty", "logs"), { recursive: true });
  writeFileSync(join(m.home, ".codex-file"), "");
  const r = m.run();
  assert.deepEqual(r.accounts.map((a) => [a.agent, a.name]), [["claude", ".claude"], ["codex", ".codex"], ["codex", ".codex-fresh"], ["codex", ".codex-work"]]);
  assert.equal(byName(r, ".codex").folder, join(m.home, ".codex"));
});

test("a CODEX_HOME folder outside the home folder is an account too, and one inside it is not listed twice", () => {
  const m = machine();
  const outside = m.codex("elsewhere", undefined, dirname(m.home));
  assert.deepEqual(m.run({ env: { CODEX_HOME: `${outside}/` } }).accounts.map((a) => a.folder), [outside]);
  const inside = m.codex(".codex-work");
  assert.deepEqual(m.run({ env: { CODEX_HOME: inside } }).accounts.map((a) => a.folder), [inside]);
});

test("a signed-in Codex account reports every limit window, its credits and the plan from the usage answer", () => {
  const m = codexSignedIn();
  assert.deepEqual(codexOf(m), {
    agent: "codex",
    name: ".codex",
    folder: join(m.home, ".codex"),
    label: "coder",
    email: "coder@example.com",
    organization: null,
    plan: "Pro",
    planType: "pro",
    usage: {
      ok: true,
      limitReached: true,
      limits: [
        { kind: "primary", name: null, usedPercent: 12.5, windowSeconds: 18000, resetsAt: iso(1798549607) },
        { kind: "secondary", name: null, usedPercent: 40, windowSeconds: 604800, resetsAt: iso(1798600000) },
        { kind: "primary", name: "GPT-5-Codex-Spark", usedPercent: 100, windowSeconds: 18000, resetsAt: null },
      ],
      credits: { hasCredits: true, unlimited: false, balance: "12.50" },
    },
  });
  assert.equal(m.read("security-calls"), "");
});

test("reset times convert to UTC across month, year and leap-day edges", () => {
  for (const at of [0, 951782400, 1709164800, 1767225599, 1767225600, 1798549607]) {
    const body = JSON.stringify({ rate_limit: { primary_window: WINDOW(1, 60, at) } });
    assert.equal(codexOf(codexSignedIn({ codexBody: body })).usage.limits[0].resetsAt, iso(at));
  }
});

test("the limit flag stays false when no window group has reached its limit", () => {
  const body = JSON.stringify({ rate_limit: { limit_reached: false, primary_window: WINDOW(1, 60, null) } });
  assert.equal(codexOf(codexSignedIn({ codexBody: body })).usage.limitReached, false);
});

test("the code review limit is listed under its own name", () => {
  const body = JSON.stringify({ rate_limit: null, code_review_rate_limit: { primary_window: WINDOW(5, 604800, null) } });
  assert.deepEqual(codexOf(codexSignedIn({ codexBody: body })).usage.limits, [{ kind: "primary", name: "code_review", usedPercent: 5, windowSeconds: 604800, resetsAt: null }]);
});

test("credits are null when absent, and a numeric balance is kept as text", () => {
  const usage = (credits) => codexOf(codexSignedIn({ codexBody: JSON.stringify({ rate_limit: { primary_window: WINDOW(1, 60, null) }, ...credits }) })).usage.credits;
  assert.equal(usage({}), null);
  assert.equal(usage({ credits: null }), null);
  assert.deepEqual(usage({ credits: { has_credits: true, unlimited: true, balance: 7 } }), { hasCredits: true, unlimited: true, balance: "7" });
});

test("the Codex token and account id go to curl on its input, never in its arguments", () => {
  const m = codexSignedIn();
  m.run();
  assert.equal(m.read("codex-stdin"), `Authorization: Bearer ${CODEX_TOKEN}\nchatgpt-account-id: acct-1\n`);
  const args = m.read("codex-args");
  assert.match(args, /-H @-/);
  assert.match(args, /User-Agent: codex-cli/);
  assert.match(args, /https:\/\/chatgpt\.com\/backend-api\/wham\/usage/);
  assert.ok(!args.includes("acct-1"));
});

test("a sign-in without an account id sends only the token", () => {
  const m = machine();
  m.codex(".codex", { "auth.json": codexAuth({ accountId: null }) });
  m.run();
  assert.equal(m.read("codex-stdin"), `Authorization: Bearer ${CODEX_TOKEN}\n`);
});

test("the Codex sign-in is never refreshed or written to", () => {
  const m = codexSignedIn({ codexCode: "401", codexBody: '{"error":{"code":"token_expired"}}' });
  const dir = join(m.home, ".codex");
  const before = readFileSync(join(dir, "auth.json"), "utf8");
  m.run();
  assert.equal(readFileSync(join(dir, "auth.json"), "utf8"), before);
  assert.deepEqual(readdirSync(dir), ["auth.json"]);
  assert.equal(m.read("codex-args").split("\n").filter(Boolean).length, 1);
  assert.equal(m.read("curl-args"), "");
});

test("when the request fails the email and plan come from the stored sign-in", () => {
  const a = codexOf(codexSignedIn({ codexCode: "500", codexBody: "oops" }));
  assert.equal(a.usage.error, "http-error");
  assert.equal(a.plan, "Plus");
  assert.equal(a.label, "coder");
  assert.equal(a.email, "coder@example.com");
});

test("the label falls back to the plan, then to the folder name", () => {
  const m = machine({ codexCode: "500", codexBody: "oops" });
  m.codex(".codex", { "auth.json": codexAuth({ id: jwt(CODEX_CLAIMS, "fixture-codex-id-sig") }) });
  m.codex(".codex-bare", { "auth.json": codexAuth({ id: null }) });
  const r = m.run();
  assert.deepEqual([byName(r, ".codex").label, byName(r, ".codex").email], ["Plus", null]);
  assert.deepEqual([byName(r, ".codex-bare").label, byName(r, ".codex-bare").plan], [".codex-bare", null]);
});

for (const [label, files, error] of [
  ["a folder with no sign-in", { "config.toml": "model = \"o3\"\n" }, "not-signed-in"],
  ["a folder whose config keeps a file store", { "config.toml": 'cli_auth_credentials_store = "file"\n' }, "not-signed-in"],
  ["a folder whose sign-in is in the keyring", { "config.toml": 'cli_auth_credentials_store = "keyring"\n' }, "keyring-store"],
  ["a folder whose sign-in may be in the keyring", { "config.toml": '  cli_auth_credentials_store="auto"\n' }, "keyring-store"],
  ["an API key sign-in", { "auth.json": JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "fixture-openai-key" }) }, "api-key"],
  ["a sign-in without tokens", { "auth.json": JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null }) }, "credentials-unreadable"],
]) {
  test(`${label} is reported as ${error}, and nothing is sent`, () => {
    const m = machine();
    m.codex(".codex", files);
    const usage = codexOf(m).usage;
    assert.equal(usage.ok, false);
    assert.equal(usage.error, error);
    assert.equal(typeof usage.message, "string");
    assert.equal(m.read("codex-args"), "");
  });
}

test("an expired Codex token says the account is idle, and nothing is sent", () => {
  const m = machine();
  const exp = NOW_S - 60;
  m.codex(".codex", { "auth.json": codexAuth({ access: jwt({ exp }, "fixture-codex-access-sig") }) });
  const a = codexOf(m);
  assert.deepEqual([a.usage.ok, a.usage.error, a.usage.expiredAt], [false, "idle", exp * 1000]);
  assert.match(a.usage.message, /Codex refreshes it on next use/);
  assert.equal(a.plan, "Plus");
  assert.equal(m.read("codex-args"), "");
});

test("a Codex token with no readable expiry is treated as live and sent", () => {
  for (const access of ["fixture-codex-opaque", jwt({ sub: "x" }, "fixture-codex-access-sig")]) {
    const m = machine();
    m.codex(".codex", { "auth.json": codexAuth({ access }) });
    assert.equal(byName(m.run(), ".codex").usage.ok, true);
    assert.equal(m.read("codex-stdin"), `Authorization: Bearer ${access}\nchatgpt-account-id: acct-1\n`);
  }
});

for (const [label, code, body, error] of [
  ["an expired-token 401", "401", '{"detail":{"code":"token_expired","message":"Provided authentication token is expired."}}', "idle"],
  ["any other 401", "401", '{"detail":"Unauthorized"}', "token-rejected"],
  ["a 403", "403", "{}", "token-rejected"],
  ["a 500", "500", "oops", "http-error"],
  ["a 200 that is not JSON", "200", "<html>", "bad-response"],
  ["a 200 with trailing text", "200", '{"rate_limit":null} extra', "bad-response"],
  ["a 200 that is not an object", "200", "[1]", "bad-response"],
  ["a 200 whose rate_limit is not an object", "200", '{"rate_limit":"on"}', "bad-response"],
  ["a 200 whose window is not an object", "200", '{"rate_limit":{"primary_window":3}}', "bad-response"],
  ["a 200 with a non-numeric used percent", "200", '{"rate_limit":{"primary_window":{"used_percent":"high"}}}', "bad-response"],
  ["a 200 with a text reset time", "200", '{"rate_limit":{"primary_window":{"used_percent":1,"reset_at":"soon"}}}', "bad-response"],
  ["a 200 with a negative reset time", "200", '{"rate_limit":{"primary_window":{"used_percent":1,"reset_at":-5}}}', "bad-response"],
  ["a 200 whose extra limits are not a list", "200", '{"rate_limit":null,"additional_rate_limits":{}}', "bad-response"],
  ["a 200 whose credits have no has_credits flag", "200", '{"rate_limit":{"primary_window":{"used_percent":1}},"credits":{"balance":"1"}}', "bad-response"],
  ["a 200 whose credits are not an object", "200", '{"rate_limit":{"primary_window":{"used_percent":1}},"credits":"none"}', "bad-response"],
  ["a 200 with no rate limits", "200", '{"plan_type":"free","rate_limit":null,"additional_rate_limits":null}', "no-data"],
  ["a 200 whose windows are all empty", "200", '{"rate_limit":{"allowed":true,"primary_window":null,"secondary_window":null}}', "no-data"],
]) {
  test(`${label} from the Codex usage endpoint becomes ${error}`, () => {
    const usage = codexOf(codexSignedIn({ codexCode: code, codexBody: body })).usage;
    assert.equal(usage.ok, false);
    assert.equal(usage.error, error);
    assert.equal(typeof usage.message, "string");
  });
}

test("a no-data answer still names the plan it reports", () => {
  assert.equal(codexOf(codexSignedIn({ codexBody: '{"plan_type":"free","rate_limit":null}' })).plan, "Free");
});

test("a Codex planType is the plan_type in lower case, from the answer over the sign-in, or null when neither has one", () => {
  assert.equal(codexOf(codexSignedIn({ codexBody: '{"plan_type":"Business","rate_limit":null}' })).planType, "business");
  assert.equal(codexOf(codexSignedIn({ codexBody: '{"rate_limit":null}' })).planType, "plus");
  const m = machine();
  m.codex(".codex", { "config.toml": "" });
  assert.equal(codexOf(m).planType, null);
});

test("a Codex 429 is rate-limited, with the server's Retry-After", () => {
  const usage = codexOf(codexSignedIn({ codexCode: "429", codexBody: "{}", codexHeaders: "retry-after: 60\r\n" })).usage;
  assert.deepEqual([usage.error, usage.retryAfter], ["rate-limited", 60]);
  assert.match(usage.message, /OpenAI/);
});

test("a Codex answer behind a proxy, or with no status line, is read the same way as a Claude one", () => {
  const proxied = codexSignedIn();
  proxied.flag("codex-connect");
  assert.equal(codexOf(proxied).usage.ok, true);
  const bare = codexSignedIn();
  bare.flag("codex-nostatus");
  assert.equal(codexOf(bare).usage.error, "bad-response");
});

test("a failing Codex account leaves every Claude account reporting, and the other way round", () => {
  const m = signedIn();
  m.codex();
  m.codex(".codex-broken", { "auth.json": "{not json" });
  writeFileSync(join(m.stub, "codex-exit"), "6");
  const r = m.run();
  assert.equal(byName(r, ".claude-a").usage.ok, true);
  assert.equal(byName(r, ".codex").usage.error, "network");
  assert.match(byName(r, ".codex").usage.message, /Could not resolve host/);
  assert.equal(byName(r, ".codex-broken").usage.error, "credentials-unreadable");
  assert.equal(m.read("curl-stdin"), `Authorization: Bearer ${TOKEN}\n`);
  const back = signedIn({ code: "500", body: "oops" });
  back.codex();
  const r2 = back.run();
  assert.equal(byName(r2, ".claude-a").usage.error, "http-error");
  assert.equal(byName(r2, ".codex").usage.ok, true);
});

test("a machine without curl says so on the Codex row", () => {
  const m = codexSignedIn();
  assert.equal(codexOf(m, ".codex", { env: { PATH: m.pathWithoutCurl() } }).usage.error, "no-curl");
});

test("the Codex part runs the same under dash", { skip: !existsSync("/bin/dash") }, () => {
  const a = codexOf(codexSignedIn(), ".codex", { shell: "/bin/dash" });
  assert.equal(a.usage.ok, true);
  assert.equal(a.plan, "Pro");
});

test("a window with no length gives a null windowSeconds and still reads", () => {
  const usage = codexOf(codexSignedIn({ codexBody: '{"rate_limit":{"primary_window":{"used_percent":1}}}' })).usage;
  assert.equal(usage.ok, true);
  assert.deepEqual(usage.limits, [{ kind: "primary", name: null, usedPercent: 1, windowSeconds: null, resetsAt: null }]);
});

test("an extra limit with no limit_name is listed with a null name", () => {
  const body = JSON.stringify({ rate_limit: null, additional_rate_limits: [{ metered_feature: "codex_spark", rate_limit: { primary_window: WINDOW(7, 18000, null) } }] });
  const usage = codexOf(codexSignedIn({ codexBody: body })).usage;
  assert.equal(usage.ok, true);
  assert.deepEqual(usage.limits, [{ kind: "primary", name: null, usedPercent: 7, windowSeconds: 18000, resetsAt: null }]);
});
