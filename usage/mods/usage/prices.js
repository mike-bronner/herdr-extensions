const MTOK = 1_000_000;

export const PRICES = {
  anthropic: {
    agents: ["claude"],
    source: "https://platform.claude.com/docs/en/about-claude/pricing",
    checked: "2026-12-23",
    terms: "Claude API list prices in USD per million tokens: input, output, cache hits, 5-minute cache writes, 1-hour cache writes. Claude Haiku 5.5 takes its rate for prompts up to 100,000 tokens.",
    models: {
      "claude-fable-5-2": [8, 40, 0.2, 10, 16],
      "claude-mythos-5-2": [8, 40, 0.2, 10, 16],
      "claude-fable-5-1": [10, 50, 0.25, 12.5, 20],
      "claude-mythos-5-1": [10, 50, 0.25, 12.5, 20],
      "claude-fable-5": [10, 50, 1, 12.5, 20],
      "claude-mythos-5": [10, 50, 1, 12.5, 20],
      "claude-opus-5-6": [4, 20, 0.2, 5, 8],
      "claude-opus-5-5": [4, 20, 0.2, 5, 8],
      "claude-opus-5": [5, 25, 0.5, 6.25, 10],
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
      "claude-haiku-4-5": [1, 5, 0.1, 1.25, 2],
    },
  },
  openai: {
    agents: ["codex"],
    source: "https://developers.openai.com/api/docs/pricing",
    checked: "2026-12-23",
    terms: "OpenAI API Standard list prices in USD per million tokens, Short rates for requests up to 272,000 input tokens: input, output, cached input, 30-minute cache writes, 12-hour cache writes.",
    models: {
      "gpt-6.3-astra": [8, 40, 0.4, 10, 20],
      "gpt-6.2-sol": [2, 10, 0.1, 2.5, 5],
      "gpt-6.1-terra": [1, 5, 0.05, 1.25, 2.5],
      "gpt-6-luna": [0.1, 0.5, 0.01, 0.125, 0.25],
    },
  },
};

const normal = (model) => model.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");

export function priceOf(agent, model) {
  const list = Object.values(PRICES).find((p) => p.agents.includes(agent));
  return list?.models[normal(model)] ?? null;
}

export function estimate(rows) {
  const unpriced = new Map();
  const priced = rows.map((r) => {
    if (r.recordedCost !== null) return { ...r, cost: r.recordedCost, costSource: "recorded" };
    const p = priceOf(r.agent, r.model);
    if (!p) {
      unpriced.set(`${r.agent}\n${r.model}`, { agent: r.agent, model: r.model });
      return { ...r, cost: null, costSource: null };
    }
    const cost = (r.input * p[0] + r.output * p[1] + r.cacheRead * p[2] + r.cacheWrite * p[3] + r.cacheWriteLong * p[4]) / MTOK;
    return { ...r, cost, costSource: "list" };
  });
  return { rows: priced, unpriced: [...unpriced.values()] };
}
