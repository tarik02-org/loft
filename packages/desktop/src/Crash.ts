import * as Schema from "effect/Schema";

import type { ProcessGone } from "./electron/ElectronApp.ts";

/** One line of the log. */
export const Crash = Schema.fromJsonString(
  Schema.Struct({
    at: Schema.DateTimeUtcFromString,
    /** `Page`, or what Electron calls it, such as `GPU`. */
    process: Schema.String,
    /** Which one of its kind, such as `Network Service`. */
    name: Schema.optionalKey(Schema.String),
    // Electron can say more than its types have, and that crash is worth a line too.
    reason: Schema.String,
    exitCode: Schema.Int,
    /** Where a page was. */
    page: Schema.optionalKey(Schema.String),
    app: Schema.String,
    electron: Schema.String,
    system: Schema.String,
  }),
);

export const isCrash = ({ reason }: Pick<ProcessGone, "reason">): boolean => reason !== "clean-exit";

/** An address without what may be a secret, such as the code of a sign-in after `?` or `#`. */
export function bareAddress(address: string): string | undefined {
  const url = URL.parse(address);
  if (url === null) {
    return undefined;
  }
  // Without a host, as in `data:`, the path is all that the page has in it.
  return url.host === "" ? url.protocol : `${url.protocol}//${url.host}${url.pathname}`;
}
