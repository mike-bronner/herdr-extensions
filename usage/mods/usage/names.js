import { ownerIdOf, accountOf } from "./history.js";

export const UNKNOWN_ACCOUNT = "no known account";

const placeOf = (account, many) => [account.signedIn || !many ? null : account.machine ?? "This computer", account.label].filter(Boolean).join(" · ") || null;
const keyOf = (a, label) => JSON.stringify([a.name, a.plan, label]);

export function namesOf(groups, entries, many) {
  const emails = new Map((entries ?? []).map((e) => [ownerIdOf(e.a), e.a.email ?? null]));
  const counts = new Map();
  const ids = new Set();
  for (const e of entries ?? []) {
    const id = ownerIdOf(e.a);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const a = accountOf(e.a);
    const key = keyOf(a, placeOf(a, many));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Map(groups.map((g) => {
    const a = g.account;
    const place = placeOf(a, many);
    const email = a.signedIn && counts.get(keyOf(a, place)) > 1 ? emails.get(g.id) ?? null : null;
    const label = [place, email].filter(Boolean).join(" · ") || null;
    const known = a.signedIn;
    return [g.id, { name: a.name, plan: a.plan, label, known, spoken: [a.name, a.plan, known ? null : UNKNOWN_ACCOUNT, label].filter(Boolean).join(", ") }];
  }));
}
