import { readStdin, settle } from "./bridge.mjs";

settle(await readStdin(), process.env);
