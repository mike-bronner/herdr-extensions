import { readStdin, recordStop } from "./bridge.mjs";

recordStop(await readStdin(), process.env);
