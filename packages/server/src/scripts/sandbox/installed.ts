import { installAddresses } from "./addresses.ts";
import { installBuffer } from "./buffer.ts";
import { installConsole } from "./console.ts";
import { makeGiven } from "./given.ts";
import { installStopping } from "./stopping.ts";

/** What the sandbox runs before the script. */
export const INSTALLED = [installAddresses, installBuffer, installConsole, installStopping]
  .map((part) => `(${String(part)})((${String(makeGiven)})());`)
  .join("\n");
