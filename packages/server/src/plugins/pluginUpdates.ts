import { query } from "@loft/database/statements";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import { majorOf } from "@loft/domain/PluginBuild";
import { isTrusted } from "@loft/domain/PluginSigner";
import { notesOf, PLUGINS } from "@loft/domain/Updatable";
import { USUAL_MODE } from "@loft/domain/Update";
import { UpdateFailed } from "@loft/plugin/server/Updatables";
import type { KindOfThings, UpdatableThing } from "@loft/plugin/server/Updatables";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import type { Plugins } from "./Plugins.ts";
import { PluginStore } from "./PluginStore.ts";

/** What is said of each plugin that did not come with Loft. */
interface Said {
  readonly id: PluginId;
  readonly name: string;
  readonly said: Pick<PluginInfo, "version" | "newer" | "failed" | "updatesItself">;
}

/** Plugins among all that gets newer versions. Each has its own word for whether it updates by itself. */
export const makePluginUpdates = Effect.fn("makePluginUpdates")(function* ({
  all,
  agentsAt,
  take,
  check,
  updateItself,
}: {
  readonly all: Effect.Effect<ReadonlyArray<Said>>;
  readonly agentsAt: (id: PluginId) => Effect.Effect<number>;
  readonly take: Plugins["Service"]["take"];
  readonly check: Effect.Effect<void>;
  readonly updateItself: Plugins["Service"]["updateItself"];
}) {
  const catalog = yield* Catalog;
  const store = yield* PluginStore;

  const thingOf = ({ id, name, said }: Said): ReadonlyArray<UpdatableThing> => {
    const { version, newer, failed, updatesItself } = said;
    if (version === undefined) {
      return [];
    }
    const next = newer ?? failed;
    // With another first number it may do something else with its data, which the person is told there.
    const isToLookAt = newer !== undefined && (!isTrusted(newer.signer) || majorOf(newer.version) !== majorOf(version));
    return [
      {
        id,
        name,
        version,
        newer: next?.version,
        release: newer?.release,
        updatesItself,
        notes: notesOf(newer?.changes, newer?.page),
        place: { page: "plugins", row: id },
        agents: agentsAt(id),
        problem:
          newer === undefined && failed !== undefined
            ? `${failed.version} didn't start, so ${version} is back: ${failed.detail}`
            : undefined,
        update:
          isToLookAt || next === undefined
            ? { _tag: "Look" }
            : () =>
                Effect.catchTag(
                  take(next.build, { isPerson: false }),
                  ["NotFound", "Rejected", "SessionNeeded"],
                  ({ message }) => new UpdateFailed({ detail: message }),
                ),
      },
    ];
  };
  /** Those that somebody can look for newer versions of. */
  const followed = Effect.map(query(store.followed), (those) => those.filter(({ source }) => source._tag !== "File"));

  return {
    id: PLUGINS,
    title: "Plugins",
    all: Effect.map(all, (those) => those.flatMap(thingOf)),
    check,
    mode: {
      now: Effect.gen(function* () {
        const those = yield* followed;
        const count = those.filter(({ updatesItself }) => updatesItself).length;
        return count > 0
          ? count === those.length
            ? "itself"
            : "varies"
          : ((yield* catalog.settings).updates?.kinds?.[PLUGINS] ?? USUAL_MODE);
      }),
      say: Effect.fnUntraced(function* (mode) {
        yield* Effect.forEach(yield* followed, ({ id }) => updateItself(id, mode === "itself"), {
          discard: true,
        }).pipe(Effect.orDie);
        const { kinds } = (yield* catalog.settings).updates ?? {};
        yield* catalog.changeSettings({ updates: { kinds: { ...kinds, [PLUGINS]: mode } } });
      }),
    },
  } satisfies KindOfThings;
});
