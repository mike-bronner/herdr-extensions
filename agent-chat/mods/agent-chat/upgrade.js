const VERSION = /^\d+\.\d+\.\d+$/;

const numbers = (version) => (typeof version === "string" && VERSION.test(version) ? version.split(".").map(Number) : null);

export function olderHost(version, own) {
  const [host, mine] = [numbers(version), numbers(own)];
  if (!host || !mine) return false;
  const at = host.findIndex((part, n) => part !== mine[n]);
  return at !== -1 && host[at] < mine[at];
}

const none = (list) => Array.isArray(list) && list.length === 0;

export const quietHost = (state) => state?.ended === null && state.session_state === "idle" && none(state.requests) && none(state.queue?.items)
  && none(state.bangs) && state.pending_context === 0 && none(state.tasks) && (state.background_tasks === undefined || none(state.background_tasks));

export const upgradeDue = (state, own) => olderHost(state?.version, own) && quietHost(state);
