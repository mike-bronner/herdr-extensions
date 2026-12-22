import { exec } from "herdr";

export const EVERY = 180000;
export const RETRY = 30000;
export const PULLS = "glass-sidebar.pulls";
export const SEARCH = "glass-sidebar.search";
export const DETAILS = "glass-sidebar.details";
export const CAP = 20;
export const KINDS = ["mine", "review"];
export const STATES = ["approved", "changes", "commented", "waiting"];
export const CHECKS = ["passing", "failing", "running"];
const FIELDS = "id,number,isDraft,headRefName,baseRefName,isCrossRepository,author,reviewRequests,latestReviews,reviewDecision,title,statusCheckRollup,additions,deletions,mergeable,updatedAt,url,closingIssuesReferences,assignees";
const NODE = "id number isDraft title url headRefName baseRefName isCrossRepository headRepository { nameWithOwner } author { login } reviewDecision updatedAt additions deletions mergeable latestReviews(first: 20) { nodes { author { login } state } } "
  + "closingIssuesReferences(first: 1) { nodes { number url } } assignees(first: 20) { totalCount nodes { login } } "
  + "reviewRequests(first: 20) { nodes { requestedReviewer { __typename ... on User { login } ... on Bot { login } ... on Mannequin { login } ... on Team { name } } } } "
  + "commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { __typename ... on CheckRun { status conclusion } ... on StatusContext { state } } } } } } }";
const find = words => `search(query: "is:pr is:open archived:false ${words} sort:updated-desc", type: ISSUE, first: ${CAP}) { issueCount nodes { ... on PullRequest { ${NODE} } } }`;
export const QUERY = `query { viewer { login } mine: ${find("author:@me")} review: ${find("review-requested:@me")} }`;
const THREADS = "reviewThreads(first: 100) { totalCount nodes { isResolved } }";
const ASK = (pr, i) => `p${i}: node(id: $i${i}) { ... on PullRequest { ${THREADS}${pr.fork ? "" : ` headRef { compare(headRef: $b${i}) { aheadBy } }`} } }`;
export const detailsQuery = prs => `query(${prs.map((pr, i) => pr.fork ? `$i${i}: ID!` : `$i${i}: ID!, $b${i}: String!`).join(", ")}) { ${prs.map(ASK).join(" ")} }`;
const PULL = /^https:\/\/[^\s/?#@\\]+\/([^\s/?#]+\/[^\s/?#]+)\/pull\/(\d+)$/;
const ISSUE = /^https:\/\/[^\s/?#@\\]+\/[^\s/?#]+\/[^\s/?#]+\/issues\/(\d+)$/;
const REVIEWED = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented" };
const DECIDED = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: null };
const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export const headKey = (repo, branch) => JSON.stringify([repo, branch]);

const named = text => typeof text === "string" && text.trim() ? text : null;
const HEAD = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const headOf = text => typeof text === "string" && HEAD.test(text) ? text : null;
const count = n => Number.isInteger(n) && n >= 0 ? n : null;
const logins = list => Array.isArray(list) && list.every(named) ? [...list] : null;
const pullUrl = (url, number) => typeof url === "string" && PULL.exec(url)?.[2] === String(number) ? url : null;
export const repoOf = url => PULL.exec(url ?? "")?.[1] ?? null;
const issueOf = list => (Array.isArray(list) ? list : []).map(i => Number.isInteger(i?.number) && i.number > 0 && typeof i.url === "string" && ISSUE.exec(i.url)?.[1] === String(i.number)
  ? { number: i.number, url: i.url } : null).find(Boolean) ?? null;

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

function readOne(pr) {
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
    author, url: pullUrl(pr.url, pr.number),
    id: named(pr.id), branch: named(pr.headRefName), base: named(pr.baseRefName), fork: pr.isCrossRepository === true, issue: issueOf(pr.closingIssuesReferences),
    assignees: logins(Array.isArray(pr.assignees) ? pr.assignees.map(a => a?.login) : null),
  };
}

export function readPull(text, branch) {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new TypeError("gh did not list pull requests");
  return readOne(list.find(p => p?.headRefName === branch && p.isCrossRepository !== true));
}

const nodes = list => Array.isArray(list?.nodes) ? list.nodes : [];
const flat = node => node && {
  ...node,
  latestReviews: nodes(node.latestReviews),
  reviewRequests: nodes(node.reviewRequests).map(r => r?.requestedReviewer),
  closingIssuesReferences: nodes(node.closingIssuesReferences),
  assignees: Array.isArray(node.assignees?.nodes) && node.assignees.totalCount === node.assignees.nodes.length ? node.assignees.nodes : null,
  statusCheckRollup: nodes(nodes(node.commits)[0]?.commit?.statusCheckRollup?.contexts),
};

const headed = node => {
  const pr = readOne(flat(node)), head = headOf(node?.headRepository?.nameWithOwner);
  return pr && head ? { ...pr, head } : pr;
};

export function readSearch(text) {
  const data = JSON.parse(text)?.data, me = named(data?.viewer?.login);
  if (!me || !KINDS.every(kind => Array.isArray(data?.[kind]?.nodes) && count(data[kind].issueCount) !== null)) throw new TypeError("gh did not search pull requests");
  const found = Object.fromEntries(KINDS.map(kind => [kind, data[kind].nodes.slice(0, CAP).map(headed).filter(pr => pr?.url)]));
  return { me, ...found, total: Object.fromEntries(KINDS.map(kind => [kind, data[kind].issueCount])) };
}

function cleanPull(pr) {
  if (!pr || !Number.isInteger(pr.number) || pr.number <= 0 || typeof pr.draft !== "boolean" || !named(pr.title)) return null;
  const reviewers = Array.isArray(pr.reviewers) ? pr.reviewers.filter(r => named(r?.name) && STATES.includes(r.state)) : [];
  return {
    number: pr.number, draft: pr.draft, title: pr.title,
    reviewers: reviewers.map(r => ({ name: r.name, state: r.state, ...(r.team === true && { team: true }) })),
    review: ["approved", "changes"].includes(pr.review) ? pr.review : null,
    checks: CHECKS.includes(pr.checks) ? pr.checks : null,
    additions: count(pr.additions), deletions: count(pr.deletions), conflicts: pr.conflicts === true,
    updated: Number.isFinite(pr.updated) ? pr.updated : null,
    author: named(pr.author), url: pullUrl(pr.url, pr.number),
    id: named(pr.id), branch: named(pr.branch), base: named(pr.base), fork: pr.fork === true, ...(headOf(pr.head) && { head: pr.head }), issue: issueOf([pr.issue]), assignees: logins(pr.assignees),
  };
}

export const pullOf = (saved, repo, branch) => saved && typeof saved === "object" && repo && branch ? cleanPull(saved[headKey(repo, branch)]) : null;

export function searchOf(saved) {
  const found = Object.fromEntries(KINDS.map(kind => [kind, (Array.isArray(saved?.[kind]) ? saved[kind] : []).slice(0, CAP).map(cleanPull).filter(pr => pr?.url)]));
  return { me: named(saved?.me), ...found, total: Object.fromEntries(KINDS.map(kind => [kind, Math.max(count(saved?.total?.[kind]) ?? 0, found[kind].length)])) };
}

export const askable = prs => [...new Map(prs.filter(pr => pr?.url && pr.id && (pr.fork || pr.base)).map(pr => [pr.url, pr])).values()];

export function readDetails(text, asked) {
  const data = JSON.parse(text)?.data;
  if (!data || typeof data !== "object") throw new TypeError("gh did not read pull request details");
  return Object.fromEntries(asked.flatMap((pr, i) => {
    const node = data[`p${i}`], threads = node?.reviewThreads;
    if (!node || typeof node !== "object") return [];
    const whole = Array.isArray(threads?.nodes) && threads.totalCount === threads.nodes.length;
    return [[pr.url, { threads: whole ? threads.nodes.filter(t => t?.isResolved === false).length : null, behind: count(node.headRef?.compare?.aheadBy) }]];
  }));
}

export function detailOf(saved, url) {
  const seen = saved && typeof saved === "object" && typeof url === "string" && Object.hasOwn(saved, url) ? saved[url] : null;
  return { threads: count(seen?.threads), behind: count(seen?.behind) };
}

export class Pulls {
  constructor() {
    this.known = new Map();
    this.pending = new Set();
  }

  due(heads, now) {
    for (const key of this.known.keys()) if (!heads.has(key)) this.known.delete(key);
    const due = [...heads].filter(([key]) => !this.pending.has(key) && (!this.known.has(key) || now - this.known.get(key).at >= this.known.get(key).wait));
    for (const [key] of due) this.pending.add(key);
    return due.map(([key, head]) => ({ key, ...head }));
  }

  async look({ key, machine, cwd, branch }) {
    let found = null;
    try {
      const r = await exec("gh", ["pr", "list", "--state", "open", `--head=${branch}`, "--json", FIELDS], { cwd, on: machine, timeout: 20000 });
      if (r.code === 0) found = { pr: readPull(r.stdout, branch) };
    } catch {}
    this.known.set(key, { at: Date.now(), pr: found ? found.pr : this.known.get(key)?.pr ?? null, wait: found ? EVERY : RETRY });
    this.pending.delete(key);
  }

  shown() {
    return Object.fromEntries([...this.known].filter(([, seen]) => seen.pr).map(([key, seen]) => [key, seen.pr]));
  }
}

export class Search {
  constructor(saved) {
    this.at = null;
    this.wait = EVERY;
    this.pending = false;
    this.found = searchOf(saved);
  }

  due(now) {
    if (this.pending || (this.at !== null && now - this.at < this.wait)) return false;
    this.pending = true;
    return true;
  }

  async look() {
    let found = null;
    try {
      const r = await exec("gh", ["api", "graphql", "-f", `query=${QUERY}`], { on: null, timeout: 20000 });
      if (r.code === 0) found = readSearch(r.stdout);
    } catch {}
    if (found) this.found = found;
    this.wait = found ? EVERY : RETRY;
    this.at = Date.now();
    this.pending = false;
  }

  shown() {
    return this.found;
  }
}

export class Details extends Search {
  constructor() {
    super();
    this.found = {};
  }

  async look(asked) {
    let found = {};
    try {
      const vars = asked.flatMap((pr, i) => ["-f", `i${i}=${pr.id}`, ...(pr.fork ? [] : ["-f", `b${i}=${pr.base}`])]);
      const r = await exec("gh", ["api", "graphql", "-f", `query=${detailsQuery(asked)}`, ...vars], { on: null, timeout: 20000 });
      found = readDetails(r.stdout, asked);
    } catch {}
    this.found = found;
    this.at = Date.now();
    this.pending = false;
  }
}
