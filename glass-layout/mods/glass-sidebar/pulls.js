import { exec } from "herdr";

export const EVERY = 180000;
export const PULLS = "glass-sidebar.pulls";
export const STATES = ["approved", "changes", "commented", "waiting"];
const FIELDS = "number,isDraft,headRefName,isCrossRepository,author,reviewRequests,latestReviews";
const REVIEWED = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented" };

export const headKey = (repo, branch) => JSON.stringify([repo, branch]);

const named = text => typeof text === "string" && text.trim() ? text : null;

export function readPull(text, branch) {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new TypeError("gh did not list pull requests");
  const pr = list.find(p => p?.headRefName === branch && p.isCrossRepository !== true);
  if (!pr || !Number.isInteger(pr.number) || pr.number <= 0 || typeof pr.isDraft !== "boolean") return null;
  const author = named(pr.author?.login), seen = new Map();
  for (const r of Array.isArray(pr.latestReviews) ? pr.latestReviews : []) {
    const who = named(r?.author?.login);
    if (who && who !== author && REVIEWED[r.state]) seen.set(who, { name: who, state: REVIEWED[r.state] });
  }
  for (const r of Array.isArray(pr.reviewRequests) ? pr.reviewRequests : []) {
    const login = named(r?.login), who = login ?? named(r?.name);
    if (who) seen.set(who, { name: who, state: "waiting", ...(!login && { team: true }) });
  }
  return { number: pr.number, draft: pr.isDraft, reviewers: [...seen.values()] };
}

export function pullOf(saved, repo, branch) {
  const pr = saved && typeof saved === "object" && repo && branch ? saved[headKey(repo, branch)] : null;
  if (!pr || !Number.isInteger(pr.number) || pr.number <= 0 || typeof pr.draft !== "boolean") return null;
  const reviewers = Array.isArray(pr.reviewers) ? pr.reviewers.filter(r => named(r?.name) && STATES.includes(r.state)) : [];
  return { number: pr.number, draft: pr.draft, reviewers: reviewers.map(r => ({ name: r.name, state: r.state, ...(r.team === true && { team: true }) })) };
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
