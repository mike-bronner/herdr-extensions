export const CARD_TRACE_LINES = 500;

const BUILDS = Symbol.for("agent-chat.builds");
export const traceIds = (list) => (Array.isArray(list) ? list.map((item) => item?.id ?? item?.request_id ?? null) : null);

export function createCardTrace({ path, build, now, io }) {
  const lines = [];
  let busy = false;
  let dirty = false;
  let made = false;

  function flush() {
    if (busy || !dirty) return;
    busy = true;
    dirty = false;
    const text = lines.join("");
    const done = () => {
      busy = false;
      flush();
    };
    Promise.resolve()
      .then(() => made || io.mkdir(path.slice(0, path.lastIndexOf("/"))))
      .then(() => {
        made = true;
        return io.write(path, text);
      })
      .then(done, done);
  }

  return {
    note(kind, fields = {}) {
      try {
        lines.push(`${JSON.stringify({ at: now(), build, builds: globalThis[BUILDS] ?? null, kind, ...fields })}\n`);
        if (lines.length > CARD_TRACE_LINES) lines.splice(0, lines.length - CARD_TRACE_LINES);
        dirty = true;
        flush();
      } catch {}
    },
  };
}
