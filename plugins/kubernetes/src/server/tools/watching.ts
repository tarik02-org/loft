import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { WatchFor } from "../../Watch.ts";
import { Said, saidOf } from "../chain.ts";
import { meant } from "../finding.ts";
import { healthOf } from "../health.ts";
import type { Health } from "../health.ts";
import { nameOf } from "../object.ts";
import type { Ref } from "../object.ts";
import type { Watches } from "../Watches.ts";
import { fromCluster, One } from "./kit.ts";
import type { Kit } from "./kit.ts";

const Watched = Schema.Struct({
  resource: Schema.String,
  ...Said,
  isWatched: Schema.Boolean,
});

/** Why there is nothing to wait for; nothing where there is. */
const overBy = (on: WatchFor, health: Health): string | undefined => {
  if (health._tag === "Ready" && on !== "failed") {
    return "It is ready now, so nothing is watched.";
  }
  return health._tag === "Failed" && on === "settled"
    ? "It has failed already, so nothing is watched. Watch for `ready` to wait until it recovers."
    : undefined;
};

/** What wakes agents. */
export const makeWatchingTools = ({ on: onCluster }: Kit, watches: Watches["Service"]) => {
  const ofSame = Effect.fnUntraced(function* (clusterId: string, { kind, name, namespace }: Ref) {
    const { threadId } = yield* Caller;
    return (yield* watches.list([threadId])).find(
      (one) =>
        one.clusterId === clusterId &&
        one.group === kind.group &&
        one.kind === kind.kind &&
        one.name === name &&
        one.namespace === (namespace ?? null),
    );
  });
  return [
    PluginTool.make({
      name: "watch",
      category: "read",
      description:
        "Wakes you once a resource is ready or has failed, such as the rollout of a Deployment or a HelmRelease. Answers how it is now. Then end your turn, and never poll. What lasts only seconds doesn't wake you.",
      input: Schema.Struct({
        ...One,
        on: Schema.optionalKey(
          WatchFor.annotate({
            description:
              "`settled`, as without it: once it is ready or has failed. `ready`: only once it is ready. `failed`: each time that it fails, until you stop it.",
          }),
        ),
        note: Schema.NonEmptyString.annotate({ description: "What you want to do then" }),
      }),
      output: Watched,
      run: ({ cluster, on = "settled", note, ...one }) =>
        onCluster(
          cluster,
          Effect.fnUntraced(function* (reached) {
            const { threadId } = yield* Caller;
            const ref = yield* meant(reached, one);
            const health = healthOf(yield* reached.api.get(ref), yield* Clock.currentTimeMillis);
            if (health._tag === "Unknown") {
              return yield* Tool.failed(`${nameOf(ref)} doesn't say how it does, so there is nothing to wait for`);
            }
            const over = overBy(on, health);
            if (over === undefined) {
              yield* watches.add({
                threadId,
                clusterId: reached.cluster.id,
                group: ref.kind.group,
                kind: ref.kind.kind,
                namespace: ref.namespace ?? null,
                name: ref.name,
                on,
                note,
                // How it is now is no news.
                told: health._tag === "Failed" ? "failed" : null,
              });
            }
            const value = { resource: nameOf(ref), ...saidOf(health), isWatched: over === undefined };
            const { text } = fromCluster(`How ${nameOf(ref)} in ${cluster} is now`, value);
            return { value, text: `${text}\n${over ?? "Watched. End your turn once nothing else is left to do."}` };
          }),
        ),
    }),
    PluginTool.make({
      name: "stop_watching",
      category: "read",
      description: "Ends a watch, so that it wakes you no more.",
      rareFor: "ending a watch on a Kubernetes resource",
      input: Schema.Struct(One),
      run: ({ cluster, ...one }) =>
        onCluster(
          cluster,
          Effect.fnUntraced(function* (reached) {
            const ref = yield* meant(reached, one);
            const watch = yield* ofSame(reached.cluster.id, ref);
            if (watch === undefined) {
              return yield* Tool.failed(`You don't watch ${nameOf(ref)} in ${cluster}`);
            }
            yield* watches.stop(watch.id);
            return `${nameOf(ref)} in ${cluster} is no longer watched`;
          }),
        ),
    }),
  ];
};
