export const PUMP_MS = 25;

export function createPump(now) {
  let sleepers = [];
  let work = [];
  let dirty = false;
  let closed = false;
  let holds = 0;
  return {
    sleep: (ms = 0) => new Promise((resolve) => sleepers.push({ at: now() + ms, resolve })),
    mark() {
      dirty = true;
    },
    later(step) {
      work.push(step);
    },
    close() {
      closed = true;
      work = [];
    },
    hold(work) {
      holds += 1;
      return Promise.resolve().then(work).finally(() => {
        holds -= 1;
      });
    },
    idle: () => closed && !sleepers.length && !holds,
    run(cx, failed = () => {}) {
      const at = now();
      const due = sleepers.filter((sleeper) => sleeper.at <= at);
      sleepers = sleepers.filter((sleeper) => sleeper.at > at);
      for (const sleeper of due) sleeper.resolve();
      if (closed) return;
      const steps = work;
      work = [];
      for (const step of steps) {
        try {
          step(cx);
        } catch (error) {
          failed(error);
        }
      }
      if (!dirty) return;
      dirty = false;
      try {
        cx.notify();
      } catch (error) {
        failed(error);
      }
    },
  };
}
