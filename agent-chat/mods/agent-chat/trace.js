export const TRACE_EVENTS = 300;
export const TRACE_TEXT = 2000;
export const TRACE_TAIL_MS = 60000;
export const TRACE_LIMIT_MS = 10000;

const clip = (value) => (typeof value === "string" && value.length > TRACE_TEXT ? value.slice(0, TRACE_TEXT) : value);

export const quiet = { note() {}, anomaly() {}, flush() {} };

export function createTrace({ path, now, io }) {
  const events = [];
  let anomalyAt = null;
  let dirty = false;
  let writing = null;
  let written;

  function note(kind, fields = {}) {
    events.push({ at: now(), kind, ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, clip(value)])) });
    if (events.length > TRACE_EVENTS) events.splice(0, events.length - TRACE_EVENTS);
    if (anomalyAt !== null && now() - anomalyAt <= TRACE_TAIL_MS) dirty = true;
  }

  async function write(text, expected) {
    if (expected === undefined) {
      await io.mkdir(path.slice(0, path.lastIndexOf("/")));
      expected = await io.read(path);
    }
    await io.write(path, text, expected);
  }

  function flush() {
    if (writing && now() - writing.at >= TRACE_LIMIT_MS) {
      writing = null;
      written = undefined;
      dirty = true;
    }
    if (!dirty || writing) return writing?.done ?? Promise.resolve();
    dirty = false;
    const text = events.map((event) => `${JSON.stringify(event)}\n`).join("");
    const run = { at: now() };
    run.done = Promise.resolve().then(() => write(text, written)).then(() => {
      if (writing !== run) return;
      writing = null;
      written = text;
      return flush();
    }, () => {
      if (writing !== run) return;
      writing = null;
      written = undefined;
      dirty = true;
    });
    writing = run;
    return run.done;
  }

  return {
    note,
    anomaly(kind, fields) {
      anomalyAt = now();
      note(kind, fields);
      return flush();
    },
    flush,
  };
}
