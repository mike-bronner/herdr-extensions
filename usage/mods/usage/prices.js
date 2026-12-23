const MTOK = 1_000_000;

export const PRICES = {
  anthropic: {
    agents: ["claude", "opencode"],
    source: "https://platform.claude.com/docs/en/about-claude/pricing",
    checked: "2026-12-23",
    terms: "Claude API list prices in USD per million tokens: input, output, cache hits, 5-minute cache writes, 1-hour cache writes. Claude 4.6 and later models, except Claude Haiku 5.5, have one rate for the whole context window. Claude Haiku 5.5 takes its higher rate for a prompt over 100,000 tokens, cache reads and writes included. Fast mode lists input and output, and each model's own cache multipliers apply on top.",
    long: { "claude-haiku-5-5": 100_000 },
    models: {
      "claude-fable-5-2": [8, 40, 0.2, 10, 16],
      "claude-fable-5-2 (fast)": [16, 80, 0.4, 20, 32],
      "claude-mythos-5-2": [8, 40, 0.2, 10, 16],
      "claude-mythos-5-2 (fast)": [16, 80, 0.4, 20, 32],
      "claude-fable-5-1": [10, 50, 0.25, 12.5, 20],
      "claude-mythos-5-1": [10, 50, 0.25, 12.5, 20],
      "claude-fable-5": [10, 50, 1, 12.5, 20],
      "claude-mythos-5": [10, 50, 1, 12.5, 20],
      "claude-opus-5-6": [4, 20, 0.2, 5, 8],
      "claude-opus-5-6 (fast)": [8, 40, 0.4, 10, 16],
      "claude-opus-5-5": [4, 20, 0.2, 5, 8],
      "claude-opus-5-5 (fast)": [8, 40, 0.4, 10, 16],
      "claude-opus-5": [5, 25, 0.5, 6.25, 10],
      "claude-opus-5 (fast)": [10, 50, 1, 12.5, 20],
      "claude-opus-4-8": [5, 25, 0.5, 6.25, 10],
      "claude-opus-4-7": [5, 25, 0.5, 6.25, 10],
      "claude-opus-4-6": [5, 25, 0.5, 6.25, 10],
      "claude-opus-4-5": [5, 25, 0.5, 6.25, 10],
      "claude-opus-4-1": [15, 75, 1.5, 18.75, 30],
      "claude-opus-4": [15, 75, 1.5, 18.75, 30],
      "claude-sonnet-5-6": [2, 10, 0.1, 2.5, 4],
      "claude-sonnet-5-5": [2, 10, 0.1, 2.5, 4],
      "claude-sonnet-5": [2, 10, 0.2, 2.5, 4],
      "claude-sonnet-4-6": [3, 15, 0.3, 3.75, 6],
      "claude-sonnet-4-5": [3, 15, 0.3, 3.75, 6],
      "claude-sonnet-4": [3, 15, 0.3, 3.75, 6],
      "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125, 0.2],
      "claude-haiku-5-5 (long)": [0.5, 2.5, 0.05, 0.625, 1],
      "claude-haiku-4-5": [1, 5, 0.1, 1.25, 2],
    },
  },
  openai: {
    agents: ["codex", "opencode"],
    source: "https://developers.openai.com/api/docs/pricing",
    checked: "2026-12-23",
    terms: "OpenAI API Standard list prices in USD per million tokens: input, output, cached input, 30-minute cache writes, 12-hour cache writes. Short rates apply up to 272,000 input tokens, cached input included, and Long rates above that.",
    long: { "gpt-6.3-astra": 272_000, "gpt-6.2-sol": 272_000, "gpt-6.1-terra": 272_000, "gpt-6-luna": 272_000 },
    models: {
      "gpt-6.3-astra": [8, 40, 0.4, 10, 20],
      "gpt-6.3-astra (long)": [16, 60, 0.8, 20, 40],
      "gpt-6.2-sol": [2, 10, 0.1, 2.5, 5],
      "gpt-6.2-sol (long)": [4, 15, 0.2, 5, 10],
      "gpt-6.1-terra": [1, 5, 0.05, 1.25, 2.5],
      "gpt-6.1-terra (long)": [2, 7.5, 0.1, 2.5, 5],
      "gpt-6-luna": [0.1, 0.5, 0.01, 0.125, 0.25],
      "gpt-6-luna (long)": [0.2, 0.75, 0.02, 0.25, 0.5],
    },
  },
};

export const LONG = Object.assign({}, ...Object.values(PRICES).map((p) => p.long));

const normal = (model) => {
  const [, base, tags] = model.match(/^(.*?)((?: \((?:fast|long)\))*)$/);
  return base.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "") + tags;
};

export function priceOf(agent, model) {
  const key = normal(model);
  return Object.values(PRICES).find((p) => p.agents.includes(agent) && p.models[key])?.models[key] ?? null;
}

export function estimate(rows) {
  const unpriced = new Map();
  const known = new Map();
  const priced = rows.map((r) => {
    if (r.recordedCost !== null) return { ...r, cost: r.recordedCost, costSource: "recorded" };
    const key = `${r.agent}\n${r.model}`;
    if (!known.has(key)) known.set(key, priceOf(r.agent, r.model));
    const p = known.get(key);
    if (!p) {
      unpriced.set(key, { agent: r.agent, model: r.model });
      return { ...r, cost: null, costSource: null };
    }
    const cost = (r.input * p[0] + r.output * p[1] + r.cacheRead * p[2] + r.cacheWrite * p[3] + r.cacheWriteLong * p[4]) / MTOK;
    return { ...r, cost, costSource: "list" };
  });
  return { rows: priced, unpriced: [...unpriced.values()] };
}
