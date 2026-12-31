import { exec } from "herdr";

export const EVERY = 180000;
export const RETRY = 30000;
export const PULLS = "glass-sidebar.pulls";
export const SEARCH = "glass-sidebar.search";
export const DETAILS = "glass-sidebar.details";
export const MORE = "glass-sidebar.more";
export const CAP = 100;
export const MOST = 1000;
export const BATCH = 10;
export const AT_ONCE = 3;
export const KINDS = ["mine", "review"];
export const STATES = ["approved", "changes", "commented", "waiting"];
export const CHECKS = ["passing", "failing", "running", "none"];
const FIELDS = "id,number,isDraft,headRefName,baseRefName,isCrossRepository,author,reviewRequests,latestReviews,reviewDecision,statusCheckRollup,headRefOid,title,additions,deletions,mergeable,updatedAt,url,closingIssuesReferences,assignees";
const REVIEWS = "latestReviews(first: 20) { totalCount nodes { author { login } state } } latestOpinionatedReviews(first: 20) { totalCount nodes { author { login } state } } ";
const REQUESTS = "reviewRequests(first: 20) { totalCount nodes { requestedReviewer { __typename ... on User { login } ... on Bot { login } ... on Mannequin { login } ... on Team { name } } } } ";
const COMMITS = "commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { totalCount nodes { __typename ... on CheckRun { name status conclusion startedAt checkSuite { workflowRun { event workflow { name } } } } ... on StatusContext { context state createdAt } } } } } } }";
const RULES = "branchProtectionRule { requiresApprovingReviews requiredApprovingReviewCount requiresStatusChecks requiredStatusCheckContexts requiresDeployments } refUpdateRule { requiredApprovingReviewCount requiredStatusCheckContexts } "
  + "rules(first: 100) { totalCount nodes { type parameters { ... on PullRequestParameters { requiredApprovingReviewCount } ... on RequiredStatusChecksParameters { requiredStatusChecks { context } } ... on WorkflowsParameters { workflows { path } } } } } ";
const GATE = `baseRef { target { oid } ${RULES}} repository { defaultBranchRef { ${RULES}} trunk: defaultBranchRef { name } } `
  + "pushers: latestOpinionatedReviews(first: 20) { totalCount nodes { state authorCanPushToRepository } } ";
const GATED = ["baseRef", "repository", "pushers"];
const NODE = "id number isDraft title url headRefName baseRefName isCrossRepository headRepository { nameWithOwner } author { login } reviewDecision updatedAt headRefOid additions deletions mergeable "
  + "closingIssuesReferences(first: 1) { nodes { number url } } assignees(first: 20) { totalCount nodes { login } }";
const FACTS = ` updatedAt headRefOid reviewDecision author { login } ${REVIEWS}${GATE}${REQUESTS}${COMMITS}`;
const TIMELINE = " timelineItems(last: 20, itemTypes: [REVIEW_REQUESTED_EVENT, READY_FOR_REVIEW_EVENT]) { nodes { __typename ... on ReviewRequestedEvent { createdAt requestedReviewer { __typename ... on User { login } ... on Team { name } } } ... on ReadyForReviewEvent { createdAt } } }";
const WORDS = { mine: "author:@me", review: "review-requested:@me" };
const find = (kind, after = "") => `search(query: "is:pr is:open archived:false ${WORDS[kind]} sort:updated-desc", type: ISSUE, first: ${CAP}${after}) { issueCount pageInfo { endCursor hasNextPage } nodes { ... on PullRequest { ${NODE} } } }`;
export const QUERY = `query { viewer { login } mine: ${find("mine")} review: ${find("review")} }`;
export const PAGES = Object.fromEntries(KINDS.map(kind => [kind, `query($after: String) { page: ${find(kind, ", after: $after")} }`]));
const THREADS = "reviewThreads(first: 100) { totalCount nodes { isResolved } }";
const STARTED = 50;
const STARTERS = ` starters: reviewThreads(first: ${STARTED}) { totalCount nodes { isResolved comments(first: 1) { nodes { author { login } } } } }`;
const ADDRESSABLE = ["commented", "changes"];
const addressable = pr => Array.isArray(pr?.reviewers) && pr.reviewers.some(r => r?.team !== true && ADDRESSABLE.includes(r?.state));
const PARENT = " parent: baseRef { associatedPullRequests(states: OPEN, first: 5) { totalCount nodes { number title headRefName isCrossRepository repository { nameWithOwner } } } }";
export const BOARDS = 20;
export const COLORS = ["GRAY", "BLUE", "GREEN", "YELLOW", "ORANGE", "RED", "PINK", "PURPLE"];
const PROJECTS = ` projectItems(first: ${BOARDS}, includeArchived: false) { totalCount nodes { updatedAt project { title closed } status: fieldValueByName(name: "Status") { __typename ... on ProjectV2ItemFieldSingleSelectValue { name color } } } }`;
const LINKED = projects => ` linked: closingIssuesReferences(first: 1) { nodes { number url state stateReason title } }${projects ? ` boards: closingIssuesReferences(first: 1) { nodes { number url${PROJECTS} } }` : ""}`;
const starting = (pr, known) => addressable(pr) || addressable(known.facts) || known.threads > 0;
const ASK = (pr, i, seen, projects, review) => `p${i}: node(id: $i${i}) { ... on PullRequest { ${THREADS}${FACTS}${review.has(pr.url) ? TIMELINE : ""}${starting(pr, detailOf(seen, pr.url)) ? STARTERS : ""}${PARENT}${LINKED(projects)}${pr.fork ? "" : ` headRef { compare(headRef: $b${i}) { aheadBy } }`} } }`;
export const detailsQuery = (prs, seen = {}, projects = true, review = new Set()) => `query(${prs.map((pr, i) => pr.fork ? `$i${i}: ID!` : `$i${i}: ID!, $b${i}: String!`).join(", ")}) { ${prs.map((pr, i) => ASK(pr, i, seen, projects, review)).join(" ")} }`;
const PULL = /^https:\/\/[^\s/?#@\\]+\/([^\s/?#]+\/[^\s/?#]+)\/pull\/(\d+)$/;
const ISSUE = /^https:\/\/[^\s/?#@\\]+\/[^\s/?#]+\/[^\s/?#]+\/issues\/(\d+)$/;
const REVIEWED = { APPROVED: "approved", CHANGES_REQUESTED: "changes", COMMENTED: "commented" };
const OPINION = { APPROVED: "approved", CHANGES_REQUESTED: "changes" };
const DECIDED = { APPROVED: "approved", CHANGES_REQUESTED: "changes", REVIEW_REQUIRED: null };
const FAILED = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

export const headKey = (repo, branch) => JSON.stringify([repo, branch]);

const named = text => typeof text === "string" && text.trim() ? text : null;
const HEAD = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/;
const headOf = text => typeof text === "string" && HEAD.test(text) ? text : null;
const oidOf = text => typeof text === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(text);
const count = n => Number.isInteger(n) && n >= 0 ? n : null;
const logins = list => Array.isArray(list) && list.every(named) ? [...list] : null;
const pullUrl = (url, number) => typeof url === "string" && PULL.exec(url)?.[2] === String(number) ? url : null;
export const repoOf = url => PULL.exec(url ?? "")?.[1] ?? null;
const issueUrl = (url, number) => typeof url === "string" && ISSUE.exec(url)?.[1] === String(number);
const issueOf = list => (Array.isArray(list) ? list : []).map(i => Number.isInteger(i?.number) && i.number > 0 && issueUrl(i.url, i.number)
  ? { number: i.number, url: i.url } : null).find(Boolean) ?? null;

const status = c => c?.__typename === "StatusContext";
const runOf = c => c?.checkSuite?.workflowRun;
const checkKey = c => status(c) ? named(c.context) && JSON.stringify(["status", c.context])
  : named(c?.name) && JSON.stringify(["run", named(runOf(c)?.workflow?.name) ?? named(c.workflowName) ?? "", c.name, named(runOf(c)?.event) ?? ""]);
const startOf = c => { const t = at(c?.startedAt ?? c?.createdAt); return t > 0 ? t : Infinity; };
const stateOf = c => status(c) ? c.state : c?.status === "COMPLETED" ? c.conclusion : "PENDING";

const latestOf = rollup => {
  const runs = new Map();
  rollup.forEach((c, i) => {
    const key = checkKey(c) || i;
    runs.set(key, [...runs.get(key) ?? [], c]);
  });
  return [...runs.values()].map(list => list.reduce((a, b) => startOf(b) >= startOf(a) ? b : a));
};
const failed = c => FAILED.has(stateOf(c));
const summed = (runs, whole) => runs.some(failed) ? "failing" : !whole ? null : runs.every(c => PASSED.has(stateOf(c))) ? "passing" : "running";

export function checksOf(rollup, whole = true) {
  if (!Array.isArray(rollup)) return null;
  if (!rollup.length) return whole ? "none" : null;
  return summed(latestOf(rollup), whole);
}

const nameOf = c => (status(c) ? named(c.context) : named(c?.name)) ?? "";
const TESTY = /^(test|e2e)|^(py|unit|vi|mini|php|ui)tests?$|^(specs?|pest|phpunit|phpspec|rspec|jest|mocha|jasmine|karma|cypress|playwright|dusk|behat|codeception|junit|xunit|nunit|unit|integration|acceptance|regression|smoke)$/;
const split = text => text.toLowerCase().split(/[^a-z0-9]+/);
const wordsOf = text => { const plain = named(text) ?? ""; return [...split(plain), ...split(plain.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2"))]; };
const testOf = c => [nameOf(c), status(c) ? null : runOf(c)?.workflow?.name ?? c?.workflowName].some(text => wordsOf(text).some(word => TESTY.test(word) || TESTY.test(word.replace(/\d+$/, ""))));
export function failuresOf(rollup, whole = true) {
  if (!Array.isArray(rollup)) return { failedChecks: null, testChecks: null, otherChecks: null };
  const runs = latestOf(rollup), rest = runs.filter(c => !failed(c)), failures = runs.filter(failed);
  return { failedChecks: [...new Set(failures.map(nameOf))], testChecks: [...new Set(failures.filter(testOf).map(nameOf))], otherChecks: !whole ? null : rest.length ? summed(rest, true) : "none" };
}

export const ignoredIn = (ignores, pr) => ignores?.get(repoOf(pr?.url)?.toLowerCase()) ?? null;
const OTHERS = ["passing", "running", "none"];
const optional = (pr, name) => Boolean(named(name)) && Array.isArray(pr.mustPass) && Array.isArray(pr.testChecks) && !pr.mustPass.includes(name) && !pr.testChecks.includes(name);
const failingOnly = (pr, left) => pr.checks === "failing" && Array.isArray(pr.failedChecks) && pr.failedChecks.length > 0 && pr.failedChecks.every(left);
const warned = pr => OTHERS.includes(pr.otherChecks) && failingOnly(pr, name => optional(pr, name));
export const shownChecks = pr => warned(pr) ? "warning" : pr.checks;
export const checkGroups = pr => {
  const names = Array.isArray(pr?.failedChecks) ? pr.failedChecks.filter(named) : [], known = Array.isArray(pr?.mustPass) && Array.isArray(pr?.testChecks);
  return { known, blocking: names.filter(name => !known || !optional(pr, name)), optional: known ? names.filter(name => optional(pr, name)) : [] };
};
export const mergeChecks = pr => warned(pr) ? pr.otherChecks : pr.checks;
export const sortedChecks = (pr, ignored) => failingOnly(pr, name => ignored?.has(name) || optional(pr, name)) ? pr.otherChecks ?? null : pr.checks;

const reviewOf = (decision, reviewers, quorum) => {
  if (decision === "APPROVED") return quorum === true ? "approved" : null;
  if (Object.hasOwn(DECIDED, decision ?? "")) return DECIDED[decision];
  if (reviewers.some(r => r.state === "changes")) return "changes";
  return quorum === true && reviewers.some(r => r.state === "approved") ? "approved" : null;
};

const objects = list => whole(list) && list.nodes.every(n => n && typeof n === "object");
const classicOf = rule => rule === null ? 0 : rule?.requiresApprovingReviews === false ? 0 : rule?.requiresApprovingReviews === true ? count(rule.requiredApprovingReviewCount) : null;
const updateOf = rule => rule === null ? 0 : rule && typeof rule === "object" && rule.requiredApprovingReviewCount === null ? 0 : count(rule?.requiredApprovingReviewCount);
const requiredOf = ref => {
  const rules = ref?.rules;
  if (!objects(rules)) return null;
  const counts = [classicOf(ref.branchProtectionRule), updateOf(ref.refUpdateRule), ...rules.nodes.filter(r => r.type === "PULL_REQUEST").map(r => count(r.parameters?.requiredApprovingReviewCount))];
  return counts.includes(null) ? null : Math.max(...counts);
};
const quorumOf = (node, broken) => {
  const counts = broken ? [null] : [requiredOf(node.baseRef), requiredOf(node.repository?.defaultBranchRef)], required = counts.includes(null) ? null : Math.max(...counts);
  if (required === null) return null;
  if (required === 0) return true;
  return objects(node.pushers) ? node.pushers.nodes.filter(r => r.state === "APPROVED" && r.authorCanPushToRepository === true).length >= required : null;
};
const contexts = list => Array.isArray(list) && list.every(named) ? list : null;
const classicChecks = rule => rule === null ? [] : rule?.requiresDeployments !== false ? null : rule.requiresStatusChecks === false ? [] : rule.requiresStatusChecks === true ? contexts(rule.requiredStatusCheckContexts) : null;
const updateChecks = rule => rule === null || rule && typeof rule === "object" && rule.requiredStatusCheckContexts === null ? [] : contexts(rule?.requiredStatusCheckContexts);
const RULED = {
  REQUIRED_STATUS_CHECKS: p => Array.isArray(p?.requiredStatusChecks) ? contexts(p.requiredStatusChecks.map(c => c?.context)) : null,
  WORKFLOWS: p => Array.isArray(p?.workflows) && !p.workflows.length ? [] : null,
};
const NO_CHECKS = new Set(["CREATION", "UPDATE", "DELETION", "REQUIRED_LINEAR_HISTORY", "MERGE_QUEUE", "REQUIRED_REVIEW_THREAD_RESOLUTION", "REQUIRED_SIGNATURES", "PULL_REQUEST", "NON_FAST_FORWARD", "AUTHORIZATION", "TAG", "MERGE_QUEUE_LOCKED_REF", "LOCK_BRANCH", "MAX_REF_UPDATES",
  "COMMIT_MESSAGE_PATTERN", "COMMIT_AUTHOR_EMAIL_PATTERN", "COMMITTER_EMAIL_PATTERN", "BRANCH_NAME_PATTERN", "TAG_NAME_PATTERN", "WORKFLOW_UPDATES", "COPILOT_CODE_REVIEW", "FILE_PATH_RESTRICTION", "MAX_FILE_PATH_LENGTH", "FILE_EXTENSION_RESTRICTION", "MAX_FILE_SIZE"]);
const ruleChecks = r => Object.hasOwn(RULED, r.type ?? "") ? RULED[r.type](r.parameters) : NO_CHECKS.has(r.type) ? [] : null;
const mustPassAt = ref => {
  if (!objects(ref?.rules)) return null;
  const lists = [classicChecks(ref.branchProtectionRule), updateChecks(ref.refUpdateRule), ...ref.rules.nodes.map(ruleChecks)];
  return lists.includes(null) ? null : lists.flat();
};
const mustPassOf = (node, broken) => {
  const lists = broken ? [null] : [mustPassAt(node.baseRef), mustPassAt(node.repository?.defaultBranchRef)];
  return lists.includes(null) ? null : [...new Set(lists.flat())].sort();
};
export const unsettled = pr => (pr.decision === "APPROVED" || !pr.decision && Array.isArray(pr.reviewers) && pr.reviewers.some(r => r?.state === "approved")) && typeof pr.quorum !== "boolean";

function reviewersOf(pr, author, opinions) {
  const seen = new Map(), held = new Map();
  for (const r of Array.isArray(opinions) ? opinions : []) {
    const who = named(r?.author?.login);
    if (who && who !== author && OPINION[r.state]) held.set(who, OPINION[r.state]);
  }
  for (const r of [...Array.isArray(pr.latestReviews) ? pr.latestReviews : [], ...[...held.keys()].map(login => ({ author: { login } }))]) {
    const who = named(r?.author?.login), state = held.get(who) ?? REVIEWED[r?.state];
    if (who && who !== author && state && !seen.has(who)) seen.set(who, { name: who, state });
  }
  for (const r of Array.isArray(pr.reviewRequests) ? pr.reviewRequests : []) {
    const login = named(r?.login), who = login ?? named(r?.name);
    if (who) seen.set(who, { name: who, state: "waiting", ...(!login && { team: true }) });
  }
  return [...seen.values()];
}

const namedIn = list => Array.isArray(list) && list.every(r => Boolean(named(r?.login) ?? named(r?.name)));

const decisionOf = decision => Object.hasOwn(DECIDED, decision ?? "") ? decision : null;

function readOne(pr, { opinions, statusCheckRollup, whole, quorum = null, mustPass = null, trunk = null } = {}) {
  if (!pr || !Number.isInteger(pr.number) || pr.number <= 0 || typeof pr.isDraft !== "boolean") return null;
  const { title, reviewDecision, additions, deletions, mergeable, updatedAt } = pr;
  if (!named(title)) return null;
  const author = named(pr.author?.login), reviewers = reviewersOf(pr, author, opinions), updated = Date.parse(updatedAt);
  return {
    number: pr.number, draft: pr.isDraft, title, reviewers, review: reviewOf(reviewDecision, reviewers, quorum), decision: decisionOf(reviewDecision), quorum, mustPass, checks: checksOf(statusCheckRollup, whole?.checks === true), ...failuresOf(statusCheckRollup, whole?.checks === true), wholeReviews: whole?.reviews === true, namedRequests: namedIn(pr.reviewRequests),
    additions: count(additions), deletions: count(deletions), conflicts: mergeable === "CONFLICTING" ? true : mergeable === "MERGEABLE" ? false : null, updated: Number.isFinite(updated) ? updated : null, oid: named(pr.headRefOid),
    author, url: pullUrl(pr.url, pr.number),
    id: named(pr.id), branch: named(pr.headRefName), base: named(pr.baseRefName), trunk, fork: pr.isCrossRepository === true, issue: issueOf(pr.closingIssuesReferences),
    assignees: logins(Array.isArray(pr.assignees) ? pr.assignees.map(a => a?.login) : null),
  };
}

export function readPull(text, branch) {
  const list = JSON.parse(text);
  if (!Array.isArray(list)) throw new TypeError("gh did not list pull requests");
  const pr = list.find(p => p?.headRefName === branch && p.isCrossRepository !== true);
  return readOne(pr, { statusCheckRollup: pr?.statusCheckRollup, whole: { checks: false } });
}

const nodes = list => Array.isArray(list?.nodes) ? list.nodes : [];
const whole = list => Array.isArray(list?.nodes) && list.totalCount === list.nodes.length;
const commitOf = node => nodes(node.commits)[0]?.commit;
const rollupOf = commit => !commit ? null : commit.statusCheckRollup === null ? [] : Array.isArray(commit.statusCheckRollup?.contexts?.nodes) ? commit.statusCheckRollup.contexts.nodes : null;
const flat = node => node && {
  ...node,
  latestReviews: nodes(node.latestReviews),
  reviewRequests: nodes(node.reviewRequests).map(r => r?.requestedReviewer),
  closingIssuesReferences: nodes(node.closingIssuesReferences),
  assignees: Array.isArray(node.assignees?.nodes) && node.assignees.totalCount === node.assignees.nodes.length ? node.assignees.nodes : null,
};
const extrasOf = node => ({
  opinions: nodes(node.latestOpinionatedReviews),
  statusCheckRollup: rollupOf(commitOf(node)),
  whole: { reviews: [node.latestReviews, node.latestOpinionatedReviews, node.reviewRequests].every(whole), checks: commitOf(node)?.statusCheckRollup === null || whole(commitOf(node)?.statusCheckRollup?.contexts) },
});

const at = text => typeof text === "string" && Number.isFinite(Date.parse(text)) ? Date.parse(text) : null;
const latest = list => list.reduce((a, b) => b !== null && (a === null || b > a) ? b : a, null);

function requestedOf(node, me) {
  const who = named(me)?.toLowerCase(), events = node?.timelineItems?.nodes;
  if (!who || !Array.isArray(events)) return null;
  const pending = nodes(node.reviewRequests).map(r => r?.requestedReviewer), loginOf = r => named(r?.login)?.toLowerCase();
  const teams = new Set(pending.filter(r => r?.__typename === "Team").map(r => named(r.name)).filter(Boolean));
  const mine = pending.some(r => loginOf(r) === who) ? r => loginOf(r) === who : r => r?.__typename === "Team" && teams.has(r.name);
  const request = latest(events.filter(e => e?.__typename === "ReviewRequestedEvent" && mine(e.requestedReviewer)).map(e => at(e.createdAt)));
  const ready = latest(events.filter(e => e?.__typename === "ReadyForReviewEvent").map(e => at(e.createdAt)));
  return request === null ? null : Math.max(request, ready ?? request);
}

const trunkOf = node => named(node?.repository?.trunk?.name);
const headed = node => {
  const pr = readOne(flat(node)), head = headOf(node?.headRepository?.nameWithOwner);
  return pr && { ...pr, ...(head && { head }) };
};

const trunkAt = (path, at) => path[at] === "repository" && path[at + 1] === "trunk";
const flawed = answer => Array.isArray(answer?.errors) && answer.errors.length > 0;
const searched = found => Array.isArray(found?.nodes) && count(found.issueCount) !== null;
const CURSOR = /^[A-Za-z0-9+/=_-]{1,200}$/;
const pageOf = found => {
  const end = found.pageInfo?.endCursor;
  return { list: found.nodes.slice(0, CAP).map(headed).filter(pr => pr?.url), total: found.issueCount, after: found.pageInfo?.hasNextPage === true && typeof end === "string" && CURSOR.test(end) ? end : null };
};

export function readSearch(text) {
  const answer = JSON.parse(text), data = answer?.data, me = named(data?.viewer?.login);
  if (!me || flawed(answer) || !KINDS.every(kind => searched(data?.[kind]))) throw new TypeError("gh did not search pull requests");
  const pages = Object.fromEntries(KINDS.map(kind => [kind, pageOf(data[kind])]));
  return {
    me, ...Object.fromEntries(KINDS.map(kind => [kind, pages[kind].list])),
    total: Object.fromEntries(KINDS.map(kind => [kind, pages[kind].total])),
    done: Object.fromEntries(KINDS.map(kind => [kind, pages[kind].after === null])),
    after: Object.fromEntries(KINDS.map(kind => [kind, pages[kind].after])),
  };
}

export function readPage(text) {
  const answer = JSON.parse(text), found = answer?.data?.page;
  if (flawed(answer) || !searched(found)) throw new TypeError("gh did not search pull requests");
  return pageOf(found);
}

const strings = list => Array.isArray(list) && list.every(name => typeof name === "string") ? [...list] : null;
const failuresIn = saved => ({
  failedChecks: strings(saved?.failedChecks), testChecks: strings(saved?.testChecks),
  otherChecks: OTHERS.includes(saved?.otherChecks) ? saved.otherChecks : null,
  mustPass: contexts(saved?.mustPass) && [...saved.mustPass],
});

const merged = (list, more) => {
  const seen = new Set(list.map(pr => pr.url));
  return [...list, ...more.filter(pr => !seen.has(pr.url) && seen.add(pr.url))];
};

const answered = pr => typeof pr?.conflicts === "boolean" && Number.isFinite(pr.checked);
const sameHead = (a, b) => Boolean(a && b) && Boolean(named(a.oid)) && a.oid === b.oid && a.url === b.url;
const kept = (pr, before) => answered(before) && sameHead(pr, before);
const disputed = (pr, before, rivals) => rivals.some(o => answered(o) && sameHead(pr, o) && o.conflicts !== pr.conflicts && o.checked >= before.checked);
export const keptConflicts = (pr, before, now, rivals = []) => !pr ? pr
  : typeof pr.conflicts === "boolean" ? { ...pr, checked: kept(pr, before) && before.conflicts === pr.conflicts && !disputed(pr, before, rivals) ? before.checked : now }
  : answered(before) && sameHead(pr, before) ? { ...pr, conflicts: before.conflicts, checked: before.checked } : pr;
export const withConflicts = (pr, others) => {
  const best = [pr, ...others].filter(o => answered(o) && sameHead(pr, o)).reduce((a, b) => !a || b.checked > a.checked || (b.checked === a.checked && b.conflicts) ? b : a, null);
  return best ? { ...pr, conflicts: best.conflicts, checked: best.checked } : pr;
};

function cleanPull(pr) {
  if (!pr || !Number.isInteger(pr.number) || pr.number <= 0 || typeof pr.draft !== "boolean" || !named(pr.title)) return null;
  const reviewers = Array.isArray(pr.reviewers) ? pr.reviewers.filter(r => named(r?.name) && STATES.includes(r.state)) : [];
  return {
    number: pr.number, draft: pr.draft, title: pr.title,
    reviewers: reviewers.map(r => ({ name: r.name, state: r.state, ...(r.team === true && { team: true }) })),
    review: pr.review === "changes" || (pr.review === "approved" && pr.quorum === true) ? pr.review : null,
    decision: decisionOf(pr.decision), quorum: typeof pr.quorum === "boolean" ? pr.quorum : null, checks: CHECKS.includes(pr.checks) ? pr.checks : null, ...failuresIn(pr), wholeReviews: pr.wholeReviews === true, namedRequests: pr.namedRequests === true,
    additions: count(pr.additions), deletions: count(pr.deletions), conflicts: typeof pr.conflicts === "boolean" ? pr.conflicts : null, ...(answered(pr) && { checked: pr.checked }),
    updated: Number.isFinite(pr.updated) ? pr.updated : null, oid: named(pr.oid),
    author: named(pr.author), url: pullUrl(pr.url, pr.number),
    id: named(pr.id), branch: named(pr.branch), base: named(pr.base), trunk: named(pr.trunk), fork: pr.fork === true, ...(headOf(pr.head) && { head: pr.head }), ...(Number.isFinite(pr.requested) && { requested: pr.requested }), issue: issueOf([pr.issue]), assignees: logins(pr.assignees), ...(oidOf(pr.baseOid) && { baseOid: pr.baseOid }),
    ...(Number.isFinite(pr.seen) && { seen: pr.seen }), ...(typeof pr.heldConflicts === "boolean" && { heldConflicts: pr.heldConflicts }), ...(factsIn(pr.prior) && { prior: factsIn(pr.prior) }),
  };
}

export const pullOf = (saved, repo, branch) => saved && typeof saved === "object" && repo && branch ? cleanPull(saved[headKey(repo, branch)]) : null;

export function searchOf(saved, most = MOST) {
  const all = Object.fromEntries(KINDS.map(kind => [kind, merged([], (Array.isArray(saved?.[kind]) ? saved[kind] : []).slice(0, MOST).map(cleanPull).filter(pr => pr?.url))]));
  const found = Object.fromEntries(KINDS.map(kind => [kind, all[kind].slice(0, most)]));
  return {
    me: named(saved?.me), ...found,
    total: Object.fromEntries(KINDS.map(kind => [kind, Math.max(count(saved?.total?.[kind]) ?? 0, found[kind].length)])),
    done: Object.fromEntries(KINDS.map(kind => [kind, saved?.done?.[kind] === true && all[kind].length <= most])),
  };
}

export const moreOf = saved => Object.fromEntries(KINDS.filter(kind => saved && typeof saved === "object" && ["loading", "failed"].includes(saved[kind])).map(kind => [kind, saved[kind]]));

export const batches = all => Array.from({ length: Math.ceil(all.length / BATCH) }, (_, i) => all.slice(i * BATCH, (i + 1) * BATCH));

const pooled = async (items, work) => {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  }));
  return out;
};

const newer = (a, b) => Number.isFinite(b.updated) && !(a.updated >= b.updated);
export const askable = prs => [...prs.filter(pr => pr?.url && pr.id && (pr.fork || pr.base)).reduce((all, pr) => all.has(pr.url) && !newer(all.get(pr.url), pr) ? all : all.set(pr.url, pr), new Map()).values()];

export const loginKey = name => named(name)?.toLowerCase().replace(/^app\//, "").replace(/\[bot\]$/, "") || null;

function addressedOf(nodes) {
  const open = new Set(), done = new Set();
  for (const t of nodes) {
    const first = Array.isArray(t?.comments?.nodes) ? t.comments.nodes[0] : null;
    if (typeof t?.isResolved !== "boolean" || !first || typeof first !== "object" || !Object.hasOwn(first, "author")) return null;
    const who = loginKey(first.author?.login);
    if (who) (t.isResolved ? done : open).add(who);
  }
  return [...done].filter(who => !open.has(who));
}

function startedByOf(nodes) {
  const people = new Map();
  let unknown = 0;
  for (const t of nodes) {
    const first = Array.isArray(t?.comments?.nodes) ? t.comments.nodes[0] : null;
    if (typeof t?.isResolved !== "boolean" || !first || typeof first !== "object" || !Object.hasOwn(first, "author")) return null;
    if (t.isResolved) continue;
    const who = named(first.author?.login);
    if (who) people.set(who, (people.get(who) ?? 0) + 1);
    else unknown++;
  }
  return { people: [...people].map(([name, n]) => ({ name, count: n })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)), unknown };
}

function parentOf(ref, pr) {
  const list = ref?.associatedPullRequests, repo = repoOf(pr.url)?.toLowerCase();
  if (!named(pr.base) || !repo || !Array.isArray(list?.nodes) || list.totalCount !== list.nodes.length) return null;
  const own = list.nodes.filter(p => p?.isCrossRepository === false && p.headRefName === pr.base && named(p.repository?.nameWithOwner)?.toLowerCase() === repo);
  return own.length === 1 && count(own[0].number) > 0 && named(own[0].title) ? { number: own[0].number, title: own[0].title, branch: pr.base } : null;
}

export const ISSUE_STATES = ["open", "completed", "not_planned", "duplicate"];
const CLOSED = { NOT_PLANNED: "not_planned", DUPLICATE: "duplicate" };
const issueStateOf = i => i.state === "OPEN" ? "open" : i.state !== "CLOSED" ? null : Object.hasOwn(CLOSED, i.stateReason ?? "") ? CLOSED[i.stateReason] : "completed";
const shown = text => typeof text === "string" && /[^\p{Cf}\p{Cc}\s]/u.test(text);
function boardOf(item) {
  const s = item?.status, board = named(item?.project?.title), moved = at(item?.updatedAt);
  return board && item.project.closed === false && s?.__typename === "ProjectV2ItemFieldSingleSelectValue" && shown(s.name) && COLORS.includes(s.color) && moved !== null ? { name: s.name, color: s.color, board, moved } : null;
}
const before = (a, b) => b.moved - a.moved || (a.board < b.board ? -1 : a.board > b.board ? 1 : 0) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.color < b.color ? -1 : a.color > b.color ? 1 : 0);
function statusOf(items) {
  if (!whole(items)) return null;
  const best = items.nodes.map(boardOf).filter(Boolean).sort(before)[0];
  return best ? { name: best.name, color: best.color, board: best.board } : null;
}
const issueAt = list => {
  const i = nodes(list)[0];
  return i && Number.isInteger(i.number) && i.number > 0 && issueUrl(i.url, i.number) ? i : null;
};
function linkedOf(list, boards, boardsBroken) {
  const i = issueAt(list), b = boardsBroken ? null : issueAt(boards);
  if (!i) return null;
  const state = issueStateOf(i), status = b && b.number === i.number && b.url === i.url ? statusOf(b.projectItems) : null;
  return state || status ? { number: i.number, url: i.url, state, status, ...(shown(i.title) && { title: i.title }) } : null;
}
const statusIn = s => s && typeof s === "object" && shown(s.name) && COLORS.includes(s.color) && named(s.board) ? { name: s.name, color: s.color, board: s.board } : null;
function linkedIn(l) {
  if (!l || typeof l !== "object" || !Number.isInteger(l.number) || l.number <= 0 || !issueUrl(l.url, l.number)) return null;
  const state = ISSUE_STATES.includes(l.state) ? l.state : null, status = statusIn(l.status);
  return state || status ? { number: l.number, url: l.url, state, status, ...(shown(l.title) && { title: l.title }) } : null;
}
export const withIssue = (issue, linked) => issue && linked && linked.number === issue.number && linked.url === issue.url ? { ...issue, state: linked.state, status: linked.status, ...(linked.title && { title: linked.title }) } : issue;

export const addressedBy = (addressed, r) => ADDRESSABLE.includes(r.state) && r.team !== true && Array.isArray(addressed) && addressed.includes(loginKey(r.name));

const REVIEW_FIELDS = ["author", "latestReviews", "latestOpinionatedReviews", "reviewRequests"];
const requestedIn = (node, broken, me) => !Object.hasOwn(node, "timelineItems") ? {} : { requested: broken.has("timelineItems") || broken.has("reviewRequests") ? null : requestedOf(node, me) };
const factsOf = (node, broken, me) => {
  const updated = at(node.updatedAt), oid = named(node.headRefOid), author = named(node.author?.login);
  if (broken.has("") || broken.has("updatedAt") || broken.has("headRefOid") || updated === null || !oid) return null;
  const x = extrasOf(node), reviews = !REVIEW_FIELDS.some(f => broken.has(f)) && Object.hasOwn(node, "latestOpinionatedReviews"), whole = reviews && Boolean(author);
  return {
    reviewers: reviews ? reviewersOf(flat(node), author, x.opinions) : null, wholeReviews: whole ? x.whole.reviews : false, namedRequests: whole ? namedIn(flat(node).reviewRequests) : false,
    checks: broken.has("commits") ? null : checksOf(x.statusCheckRollup, x.whole.checks), ...failuresOf(broken.has("commits") ? null : x.statusCheckRollup, x.whole.checks), updated, oid,
    quorum: quorumOf(node, GATED.some(f => broken.has(f))), mustPass: mustPassOf(node, GATED.some(f => broken.has(f))), trunk: trunkOf(node),
    ...(!broken.has("baseRef") && oidOf(node.baseRef?.target?.oid) && { baseOid: node.baseRef.target.oid }),
    ...(!broken.has("reviewDecision") && Object.hasOwn(node, "reviewDecision") && { decision: decisionOf(node.reviewDecision) }), ...requestedIn(node, broken, me),
  };
};
const brokenIn = (errors, key) => !Array.isArray(errors) ? new Set()
  : new Set(errors.flatMap(e => !Array.isArray(e?.path) || !e.path.length ? [""] : e.path[0] !== key ? [] : [e.path.length > 1 ? String(e.path[1]) : ""]));

export function readDetails(text, asked, me = null) {
  const answer = JSON.parse(text), data = answer?.data, errors = Array.isArray(answer?.errors) ? answer.errors.filter(e => !(Array.isArray(e?.path) && trunkAt(e.path, 1))) : answer?.errors;
  if (!data || typeof data !== "object") throw new TypeError("gh did not read pull request details");
  const read = list => Array.isArray(list?.nodes) && list.totalCount === list.nodes.length && list.nodes.every(t => typeof t?.isResolved === "boolean");
  return Object.fromEntries(asked.flatMap((pr, i) => {
    const node = data[`p${i}`], broken = brokenIn(errors, `p${i}`), threads = node?.reviewThreads, starters = node?.starters;
    if (!node || typeof node !== "object") return [];
    if (broken.has("")) return [[pr.url, { threads: null, behind: null, addressed: null, startedBy: null, parent: null, facts: null }]];
    const linked = broken.has("linked") ? null : linkedOf(node.linked, node.boards, broken.has("boards"));
    return [[pr.url, {
      threads: !broken.has("reviewThreads") && read(threads) ? threads.nodes.filter(t => !t.isResolved).length : null,
      behind: broken.has("headRef") ? null : count(node.headRef?.compare?.aheadBy),
      addressed: !broken.has("starters") && read(starters) ? addressedOf(starters.nodes) : null,
      startedBy: !broken.has("starters") && read(starters) ? startedByOf(starters.nodes) : null,
      parent: broken.has("parent") ? null : parentOf(node.parent, pr),
      facts: factsOf(node, broken, me),
      ...(linked && { linked }),
    }]];
  }));
}

export function detailOf(saved, url) {
  const seen = saved && typeof saved === "object" && typeof url === "string" && Object.hasOwn(saved, url) ? saved[url] : null;
  const addressed = Array.isArray(seen?.addressed) && seen.addressed.every(who => typeof who === "string" && loginKey(who) === who) ? [...seen.addressed] : null;
  const linked = linkedIn(seen?.linked), asked = versionIn(seen?.asked);
  return { threads: count(seen?.threads), behind: count(seen?.behind), addressed, startedBy: startedIn(seen?.startedBy), parent: parentIn(seen?.parent), facts: factsIn(seen?.facts), ...(linked && { linked }), ...(asked && { asked }) };
}

const versionIn = v => v && typeof v === "object" && named(v.oid) && Number.isFinite(v.updated) ? { oid: v.oid, updated: v.updated } : null;

const startedIn = s => s && typeof s === "object" && Array.isArray(s.people) && s.people.every(p => named(p?.name) && count(p.count) > 0) && count(s.unknown) !== null
  ? { people: s.people.map(p => ({ name: p.name, count: p.count })), unknown: s.unknown } : null;
const parentIn = p => p && typeof p === "object" && count(p.number) > 0 && named(p.title) && named(p.branch) ? { number: p.number, title: p.title, branch: p.branch } : null;

const reviewersIn = list => Array.isArray(list) && list.every(r => named(r?.name) && STATES.includes(r.state)) ? list.map(r => ({ name: r.name, state: r.state, ...(r.team === true && { team: true }) })) : null;
const factsIn = facts => facts && typeof facts === "object" && (facts.reviewers === null || reviewersIn(facts.reviewers)) && Number.isFinite(facts.updated) && named(facts.oid)
  ? { reviewers: facts.reviewers && reviewersIn(facts.reviewers), checks: CHECKS.includes(facts.checks) ? facts.checks : null, ...failuresIn(facts), wholeReviews: facts.reviewers !== null && facts.wholeReviews === true, namedRequests: facts.reviewers !== null && facts.namedRequests === true, quorum: typeof facts.quorum === "boolean" ? facts.quorum : null, trunk: named(facts.trunk), updated: facts.updated, oid: facts.oid, ...(oidOf(facts.baseOid) && { baseOid: facts.baseOid }),
    ...(Object.hasOwn(facts, "decision") && { decision: decisionOf(facts.decision) }), ...(Object.hasOwn(facts, "requested") && { requested: Number.isFinite(facts.requested) ? facts.requested : null }) } : null;

const current = (pr, facts) => Boolean(facts) && facts.oid === pr.oid && Number.isFinite(pr.updated) && facts.updated >= pr.updated;
export const HOLD = 120000;
export const holdsAt = (pr, now) => Number.isFinite(pr?.seen) && now >= pr.seen && now - pr.seen < HOLD;
const answeredFor = (pr, asked) => Boolean(asked) && asked.oid === pr.oid && asked.updated >= pr.updated;
export const holding = (pr, facts, asked, now) => Boolean(facts) && named(pr?.oid) && Number.isFinite(pr.updated) && !current(pr, facts) && holdsAt(pr, now) && !answeredFor(pr, asked);
const approvedNow = (pr, r) => r.state !== "approved" || pr.reviewers.some(b => b.name === r.name && b.state === "approved") ? [r] : pr.reviewers.filter(b => b.name === r.name);
const renewed = (pr, facts) => facts.oid === pr.oid ? facts.reviewers : facts.reviewers.flatMap(r => approvedNow(pr, r));
export const withFacts = (pr, facts, held = false) => {
  if (!current(pr, facts) && !held) return pr;
  const reviewers = facts.reviewers ? renewed(pr, facts) : pr.reviewers, quorum = facts.oid !== pr.oid && facts.quorum === true ? null : facts.quorum;
  const both = key => pr.checks !== "failing" ? facts[key] ?? null : Array.isArray(pr[key]) && Array.isArray(facts[key]) ? [...new Set([...pr[key], ...facts[key]])] : null;
  const failures = !Array.isArray(facts.failedChecks) ? {} : { failedChecks: both("failedChecks"), testChecks: both("testChecks"), otherChecks: facts.otherChecks ?? null };
  return { ...pr, reviewers, quorum: quorum ?? null, mustPass: facts.mustPass ?? null, trunk: facts.trunk ?? null, review: reviewOf(pr.decision, reviewers, quorum), checks: pr.checks === "failing" ? "failing" : facts.checks ?? pr.checks, ...failures, wholeReviews: facts.reviewers !== null && facts.wholeReviews, namedRequests: facts.reviewers !== null && facts.namedRequests, ...(facts.baseOid && { baseOid: facts.baseOid }) };
};

export const withDetails = (pr, facts, now = Date.now()) => {
  const known = facts ?? pr?.prior;
  if (!pr || !known || !current(pr, known) && known.oid !== pr.oid && !holdsAt(pr, now)) return pr;
  const { requested, ...shown } = current(pr, known) ? withFacts(pr, known) : withFacts({ ...pr, reviewers: known.reviewers ?? pr.reviewers }, known, true);
  const when = Object.hasOwn(known, "requested") ? known.requested : requested;
  return { ...shown, ...(Number.isFinite(when) && { requested: when }) };
};

const heavy = pr => (pr.reviewers.length > 0 || pr.checks !== null || typeof pr.quorum === "boolean") && factsIn(pr) || null;

export const LAST = 200;
const sameVersion = (a, b) => a.oid === b.oid && a.updated === b.updated && a.url === b.url;
const seenSince = (pr, before, now) => {
  if (!pr || !before) return pr;
  const seen = sameVersion(pr, before) ? before.seen : now;
  return Number.isFinite(seen) ? { ...pr, seen } : pr;
};
const earlierConflicts = (pr, last, before) => !pr || pr.conflicts !== null ? null
  : answered(last) && named(last.oid) && last.oid !== pr.oid && last.url === pr.url ? last.conflicts
  : before && before.oid === pr.oid && before.url === pr.url && typeof before.heldConflicts === "boolean" ? before.heldConflicts : null;
const withEarlier = (pr, last, before) => {
  const held = earlierConflicts(pr, last, before);
  return held === null ? pr : { ...pr, heldConflicts: held };
};
export const heldConflicts = (pr, now) => pr && pr.conflicts === null && typeof pr.heldConflicts === "boolean" && holdsAt(pr, now) ? { ...pr, conflicts: pr.heldConflicts } : pr;

export class Pulls {
  constructor(saved = null) {
    const all = Object.entries(saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}).map(([key, pr]) => [key, cleanPull(pr)]).filter(([, pr]) => pr);
    this.last = new Map(all.filter(([, pr]) => answered(pr)).slice(-LAST));
    this.saved = new Map(all);
    this.known = new Map();
    this.pending = new Set();
  }

  due(heads, now) {
    for (const key of this.known.keys()) if (!heads.has(key)) this.known.delete(key);
    const due = [...heads].filter(([key]) => !this.pending.has(key) && (!this.known.has(key) || now - this.known.get(key).at >= this.known.get(key).wait));
    for (const [key] of due) this.pending.add(key);
    return due.map(([key, head]) => ({ key, ...head }));
  }

  remember(key, pr) {
    if (!answered(pr)) return;
    this.last.delete(key);
    this.last.set(key, pr);
    if (this.last.size > LAST) this.last.delete(this.last.keys().next().value);
  }

  async look({ key, machine, cwd, branch }, rivals = () => []) {
    let found = null;
    try {
      const r = await exec("gh", ["pr", "list", "--state", "open", `--head=${branch}`, "--json", FIELDS], { cwd, on: machine, timeout: 20000 });
      if (r.code === 0) {
        const before = this.known.get(key)?.pr ?? this.saved.get(key) ?? this.last.get(key) ?? null, last = this.last.get(key) ?? null;
        found = { pr: withEarlier(keptConflicts(seenSince(readPull(r.stdout, branch), before, Date.now()), last, Date.now(), rivals()), last, before) };
      }
    } catch {}
    if (found) this.remember(key, found.pr);
    if (found) this.saved.delete(key);
    const unsure = found && heldConflicts(found.pr, Date.now()) !== found.pr;
    this.known.set(key, { at: Date.now(), pr: found ? found.pr : this.known.get(key)?.pr ?? null, wait: found && !unsure ? EVERY : RETRY });
    this.pending.delete(key);
  }

  shown() {
    return Object.fromEntries([...this.known].filter(([, seen]) => seen.pr).map(([key, seen]) => [key, seen.pr]));
  }
}

const graphql = async args => {
  const r = await exec("gh", ["api", "graphql", ...args], { on: null, timeout: 20000 });
  if (r.code !== 0) throw new Error("gh did not answer");
  return r.stdout;
};

export class Search {
  constructor(saved) {
    this.at = null;
    this.wait = EVERY;
    this.pending = false;
    this.found = searchOf(saved, CAP);
    this.size = Object.fromEntries(KINDS.map(kind => [kind, CAP]));
    this.after = Object.fromEntries(KINDS.map(kind => [kind, undefined]));
  }

  async walk(kind, list, after, want) {
    let total = list.length;
    for (let calls = Math.ceil(want / CAP) + 1; calls > 0; calls--) {
      const page = readPage(await graphql(["-f", `query=${PAGES[kind]}`, ...(after ? ["-f", `after=${after}`] : [])]));
      list = merged(list, page.list);
      total = page.total;
      after = page.after;
      if (after === null || list.length >= Math.min(want, MOST)) break;
    }
    return { list, after, total: Math.max(total, list.length) };
  }

  async more(kind, rivals = () => []) {
    let done = false;
    try {
      const page = readPage(await graphql(["-f", `query=${PAGES[kind]}`, "-f", `after=${this.after[kind]}`])), list = merged(this.found[kind], this.carried(page.list, Date.now(), rivals()));
      this.found = { ...this.found, [kind]: list, total: { ...this.found.total, [kind]: Math.max(page.total, list.length) }, done: { ...this.found.done, [kind]: page.after === null } };
      this.after[kind] = page.after;
      this.size[kind] = Math.max(this.size[kind], list.length);
      done = true;
    } catch {}
    this.pending = false;
    return done;
  }

  due(now) {
    return (this.at === null || now - this.at >= this.wait) && this.take();
  }

  take() {
    if (this.pending) return false;
    this.pending = true;
    return true;
  }

  async look(rivals = () => []) {
    let found = null;
    try {
      const { after, ...read } = readSearch(await graphql(["-f", `query=${QUERY}`]));
      for (const kind of KINDS) if (this.size[kind] > CAP && read[kind].length < this.size[kind] && after[kind] !== null) {
        const walked = await this.walk(kind, read[kind], after[kind], this.size[kind]);
        Object.assign(read, { [kind]: walked.list, total: { ...read.total, [kind]: walked.total }, done: { ...read.done, [kind]: walked.after === null } });
        after[kind] = walked.after;
      }
      this.after = after;
      found = read;
    } catch {}
    if (found) this.found = { ...found, ...Object.fromEntries(KINDS.map(kind => [kind, this.carried(found[kind], Date.now(), rivals())])) };
    this.wait = found ? EVERY : RETRY;
    this.at = Date.now();
    this.pending = false;
    return Boolean(found);
  }

  carried(list, now, rivals) {
    const before = new Map(KINDS.flatMap(kind => Array.isArray(this.found?.[kind]) ? this.found[kind] : []).map(pr => [pr.url, pr]));
    return list.map(pr => {
      const was = before.get(pr.url), kept = keptConflicts(pr, was, now, rivals), prior = was && (was.prior ?? heavy(was));
      return kept && { ...kept, seen: sameHead(kept, was) && Number.isFinite(was.seen) ? was.seen : now, ...(!Number.isFinite(kept.requested) && Number.isFinite(was?.requested) && { requested: was.requested }), ...(prior && { prior }) };
    });
  }

  settle(details) {
    const own = pr => pr.prior && Object.hasOwn(details, pr.url);
    if (!KINDS.some(kind => this.found[kind].some(own))) return;
    this.found = { ...this.found, ...Object.fromEntries(KINDS.map(kind => [kind, this.found[kind].map(pr => own(pr) ? (({ prior, ...rest }) => rest)(pr) : pr)])) };
  }

  shown() {
    return this.found;
  }
}

const versionOf = pr => JSON.stringify([pr.url, pr.oid, pr.updated]);

export const SCOPE_WAIT = 3600000;
const refused = text => {
  try {
    const errors = JSON.parse(text)?.errors;
    return Array.isArray(errors) && errors.some(e => e?.type === "INSUFFICIENT_SCOPES");
  } catch {
    return false;
  }
};

export class Details extends Search {
  constructor(saved = null) {
    super();
    this.found = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    this.tried = new Set();
    this.asking = new Map();
    this.unscoped = null;
  }

  due(now, all = []) {
    const seen = all.filter(pr => pr?.url && pr.id && (pr.fork || pr.base) && named(pr.oid) && Number.isFinite(pr.updated)), fresh = seen.some(pr => !this.tried.has(versionOf(pr)) && !current(pr, detailOf(this.found, pr.url).facts));
    if (!(fresh || this.at === null || now - this.at >= this.wait) || !this.take()) return false;
    this.tried = new Set(seen.map(versionOf));
    this.asking = new Map([...seen].sort((a, b) => a.updated - b.updated).map(pr => [pr.url, { oid: pr.oid, updated: pr.updated }]));
    return true;
  }

  async look(groups, seen = this.found, asking = this.asking, me = null, review = new Set()) {
    const found = {}, answered = new Set(), prior = seen && typeof seen === "object" ? seen : {};
    let failed = false, late = false;
    const reads = await pooled(groups, async asked => {
      let read = {};
      try {
        const vars = asked.flatMap((pr, i) => ["-f", `i${i}=${pr.id}`, ...(pr.fork ? [] : ["-f", `b${i}=${pr.base}`])]);
        const ask = projects => exec("gh", ["api", "graphql", "-f", `query=${detailsQuery(asked, seen, projects, review)}`, ...vars], { on: null, timeout: 20000 });
        const projects = this.unscoped === null || Date.now() - this.unscoped >= SCOPE_WAIT;
        let r = await ask(projects);
        if (projects && refused(r.stdout)) {
          this.unscoped = Date.now();
          r = await ask(false);
        }
        read = readDetails(r.stdout, asked, me);
        for (const pr of asked) answered.add(pr.url);
        late ||= asked.some(pr => Object.hasOwn(read, pr.url) && starting(pr, detailOf(read, pr.url)) && !starting(pr, detailOf(seen, pr.url)));
      } catch {
        failed = true;
      }
      for (const pr of asked) if (!Object.hasOwn(read, pr.url) && Object.hasOwn(prior, pr.url)) read[pr.url] = prior[pr.url];
      return read;
    });
    for (const read of reads) Object.assign(found, read);
    for (const [url, version] of asking) if (answered.has(url) && Object.hasOwn(found, url)) found[url] = { ...found[url], asked: version };
    this.found = found;
    this.wait = failed ? RETRY : late ? 0 : EVERY;
    this.at = Date.now();
    this.pending = false;
  }
}
