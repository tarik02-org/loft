import type { PagePlace } from "@loft/domain/Site";
import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

import type { Browser } from "../Browser.ts";
import { Tunnels } from "./Tunnels.ts";

export const failed = (message: string) => new Tool.ToolFailure({ message });

/** Whose a page is, whatever its address says. */
export const makePagePlace = Effect.fn("makePagePlace")(function* () {
  const tunnels = yield* Tunnels;
  return Effect.fnUntraced(function* (browser: Browser, url: string) {
    const to = yield* tunnels.leadsTo(browser, url);
    if (to._tag === "Elsewhere") {
      return yield* failed(`Nobody knows where ${new URL(url).host} leads in this browser, so no password goes there.`);
    }
    return to._tag === "Site"
      ? ({ _tag: "Web", url } satisfies PagePlace)
      : ({ _tag: "Port", environmentId: to.environmentId, port: to.port } satisfies PagePlace);
  });
});
