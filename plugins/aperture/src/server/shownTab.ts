import * as Tool from "@loft/engine/Tool";
import * as Effect from "effect/Effect";

import { encodeAnswer, tabsOf } from "./tools/kit.ts";
import { lastWatched, pictureOf, targetsOf } from "./session.ts";
import type { SessionRoutes } from "./session.ts";

/** A picture of a tab, with what it is of. */
export const shownTab = Effect.fnUntraced(function* (
  routes: SessionRoutes,
  wanted: number | undefined,
  onTab?: (tab: number) => void,
) {
  const targets = yield* targetsOf(routes);
  const target = wanted === undefined ? lastWatched(targets) : targets.find(({ tab }) => tab === wanted);
  if (target === undefined) {
    return yield* new Tool.ToolFailure({
      message: `There is no such tab. There are: ${encodeAnswer(tabsOf(targets))}`,
    });
  }
  const { tab, title, url, width } = target;
  onTab?.(tab);
  return {
    shown: { tab, title, url },
    // Each more pixel costs the model, and says no more of the page.
    images: [
      { mimeType: "image/png", bytes: yield* pictureOf(routes, tab, width) },
    ] satisfies ReadonlyArray<Tool.Image>,
  };
});
