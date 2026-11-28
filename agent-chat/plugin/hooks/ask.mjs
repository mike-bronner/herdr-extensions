import { ask, readStdin } from "./bridge.mjs";

ask(await readStdin(), process.env);
