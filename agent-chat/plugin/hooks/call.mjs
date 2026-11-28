import { readStdin, recordCall } from "./bridge.mjs";

recordCall(await readStdin(), process.env);
