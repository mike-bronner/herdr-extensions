import { exec } from "herdr";

export const EVERY = 180000;
export const PULLS = "glass-sidebar.pulls";
export const STATES = ["approved", "changes", "commented", "waiting"];
export const CHECKS = ["passing", "failing", "running"];
const FIELDS = "number,isDraft,headRefName,isCrossRepository,author,reviewRequests,latestReviews,reviewDecision,title,statusCheckRollup,additions,deletions,mergeable,updatedAt";
const REVIEWED = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented" };
const DECIDED = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: null };
const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export const headKey = (repo, branch) => JSON.stringify([repo, branch]);

const named = text => typeof text === "string" && text.trim() ? text : null;
const count = n => Number.isInteger(n) && n >= 0 ? n : null;

export function checksOf(rollup) {
  if (!Array.isArray(rollup) || !rollup.length) return null;
  const states = rollup.map(c => c?.__typename === "StatusContext" ? c.state : c?.status === "COMPLETED" ? c.conclusion : "PENDING");
  if (states.some(s => FAILED.has(s))) return "failing";
  return states.every(s => PASSED.has(s)) ? "passing" : "running";
}

const reviewOf = (decision, reviewers) => {
  if (Object.hasOwn(DECIDED, decision ?? "")) return DECIDED[decision];
  if (reviewers.some(r => r.state === "changes")) return "changes";
  return reviewers.some(r => r.state === "approved") ? "approved" : null;
};

export function readPull(text, branch) {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new TypeError("gh did not list pull requests");
  const pr = list.find(p => p?.headRefName === branch && p.isCrossRepository !== true);
  if (!pr || !Number.isInteger(pr.number) || pr.number <= 0 || typeof pr.isDraft !== "boolean") return null;
  const { title, reviewDecision, statusCheckRollup, additions, deletions, mergeable, updatedAt } = pr;
  if (!named(title)) return null;
  const author = named(pr.author?.login), seen = new Map();
  for (const r of Array.isArray(pr.latestReviews) ? pr.latestReviews : []) {
    const who = named(r?.author?.login);
    if (who && who !== author && REVIEWED[r.state]) seen.set(who, { name: who, state: REVIEWED[r.state] });
  }
  for (const r of Array.isArray(pr.reviewRequests) ? pr.reviewRequests : []) {
    const login = named(r?.login), who = login ?? named(r?.name);
    if (who) seen.set(who, { name: who, state: "waiting", ...(!login && { team: true }) });
  }
  const reviewers = [...seen.values()], updated = Date.parse(updatedAt);
  return {
    number: pr.number, draft: pr.isDraft, title, reviewers, review: reviewOf(reviewDecision, reviewers), checks: checksOf(statusCheckRollup),
    additions: count(additions), deletions: count(deletions), conflicts: mergeable === "CONFLICTING", updated: Number.isFinite(updated) ? updated : null,
  };
}

export function pullOf(saved, repo, branch) {
  const pr = saved && typeof saved === "object" && repo && branch ? saved[headKey(repo, branch)] : null;
  if (!pr || !Number.isInteger(pr.number) || pr.number <= 0 || typeof pr.draft !== "boolean" || !named(pr.title)) return null;
  const reviewers = Array.isArray(pr.reviewers) ? pr.reviewers.filter(r => named(r?.name) && STATES.includes(r.state)) : [];
  return {
    number: pr.number, draft: pr.draft, title: pr.title,
    reviewers: reviewers.map(r => ({ name: r.name, state: r.state, ...(r.team === true && { team: true }) })),
    review: ["approved", "changes"].includes(pr.review) ? pr.review : null,
    checks: CHECKS.includes(pr.checks) ? pr.checks : null,
    additions: count(pr.additions), deletions: count(pr.deletions), conflicts: pr.conflicts === true,
    updated: Number.isFinite(pr.updated) ? pr.updated : null,
  };
}

export class Pulls {
  constructor() {
    this.known = new Map();
    this.pending = new Set();
  }

  due(heads, now) {
    for (const key of this.known.keys()) if (!heads.has(key)) this.known.delete(key);
    const due = [...heads].filter(([key]) => !this.pending.has(key) && (!this.known.has(key) || now - this.known.get(key).at >= EVERY));
    for (const [key] of due) this.pending.add(key);
    return due.map(([key, head]) => ({ key, ...head }));
  }

  async look({ key, machine, cwd, branch }) {
    let pr = null;
    try {
      const r = await exec("gh", ["pr", "list", "--state", "open", `--head=${branch}`, "--json", FIELDS], { cwd, on: machine, timeout: 20000 });
      if (r.code === 0) pr = readPull(r.stdout, branch);
    } catch {}
    this.known.set(key, { at: Date.now(), pr });
    this.pending.delete(key);
  }

  shown() {
    return Object.fromEntries([...this.known].filter(([, seen]) => seen.pr).map(([key, seen]) => [key, seen.pr]));
  }
}
