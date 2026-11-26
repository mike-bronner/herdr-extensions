import { readStdin, recordSession } from "./bridge.mjs";

recordSession(await readStdin(), process.env);
