import { ask, pending, readStdin, release } from "./bridge.mjs";

const input = await readStdin();
const p = pending(input, process.env);
if (p) {
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(signal, () => {
      try { release(p); } catch {}
      process.exit(0);
    });
  }
  const out = await ask(input, process.env);
  if (out) process.stdout.write(JSON.stringify(out));
}
