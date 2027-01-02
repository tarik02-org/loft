import { ask } from "@loft/database/Store";
import { ProjectSplits } from "@loft/plugin/server/ProjectSplits";
import type { Split } from "@loft/plugin/server/ProjectSplits";
import * as Effect from "effect/Effect";

import { BrowserStore } from "./BrowserStore.ts";
import { PortStore } from "./PortStore.ts";
import { WayStore } from "./WayStore.ts";

/**
 * Both projects work with the same sessions, as if a person had attached them to the new one, so that its agent is signed in
 * where it was. They go out the same way, and reach the same ports.
 */
export const makeSharing = Effect.fn("makeSharing")(function* () {
  const browsers = yield* BrowserStore;
  const ports = yield* PortStore;
  const ways = yield* WayStore;
  return Effect.fnUntraced(function* ({ from, to }: Pick<Split, "from" | "to">) {
    for (const { environmentId, port } of yield* ports.openIn(from)) {
      yield* ports.open({ projectId: to, environmentId, port });
    }
    for (const { address, environmentId, port } of yield* ports.ledIn(from)) {
      yield* ports.lead({ projectId: to, environmentId, port }, address);
    }
    // The one that was used last goes first, and stays that.
    for (const { id: before, serverId, sessionId, label, goes } of (yield* browsers.ofProject(from)).toReversed()) {
      const id = yield* browsers.attach({ serverId, projectId: to, sessionId, label, goes });
      for (const { site, way } of yield* ways.ofBrowser(before)) {
        yield* ways.say(id, site, way);
      }
    }
  });
});

export const splits = ProjectSplits.addMade(Effect.map(makeSharing(), (share) => (split) => ask(share(split))));
