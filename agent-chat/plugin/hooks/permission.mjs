import { readStdin, recordPermission } from "./bridge.mjs";

recordPermission(await readStdin(), process.env);
