import { ask } from "@loft/database/Store";
import { HARNESSES, LINKS, LOFT_ITSELF } from "@loft/domain/Updatable";
import { USUAL_MODE } from "@loft/domain/Update";
import { UpdateFailed } from "@loft/plugin/server/Updatables";
import type { KindOfThings, UpdatableThing } from "@loft/plugin/server/Updatables";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { Engines } from "../engines/Engines.ts";
import { ComputerLinks } from "../environments/ComputerLinks.ts";
import { ComputerStore } from "../environments/ComputerStore.ts";
import { TemplateImages } from "../machines/TemplateImages.ts";
import { Harnesses } from "../providers/Harnesses.ts";
import { AllUpdates } from "./AllUpdates.ts";
import { Updates } from "./Updates.ts";

/** Loft itself, which waits by itself until no agent is in the middle of a step. */
const itself = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const updates = yield* Updates;
  return {
    id: LOFT_ITSELF,
    title: "Loft",
    all: Effect.zipWith(updates.state, updates.step, ({ version, newer, notes, release, problem }, step) => [
      {
        id: LOFT_ITSELF,
        name: "Loft",
        version,
        newer: newer ?? undefined,
        notes,
        release,
        doing: step === undefined ? undefined : { _tag: "Going", ...step },
        problem: problem ?? undefined,
        update: () => Effect.catchTag(updates.update, "Rejected", ({ detail }) => new UpdateFailed({ detail })),
      },
    ]),
    check: updates.check,
    mode: {
      now: Effect.map(catalog.settings, (settings) => settings.updates?.mode ?? USUAL_MODE),
      say: (mode) => catalog.changeSettings({ updates: { mode } }),
    },
  } satisfies KindOfThings;
});

/** Loft Link on people's computers. That one is to have it is in the database, as it may be away for a day. */
const links = Effect.gen(function* () {
  const catalog = yield* Catalog;
  const computers = yield* ComputerLinks;
  const store = yield* ComputerStore;
  const changes = yield* Changes;
  return {
    id: LINKS,
    title: "Loft Link",
    all: Effect.gen(function* () {
      const environments = yield* catalog.environments;
      return (yield* computers.list).flatMap(
        ({ environmentId, system, state, version, update }): ReadonlyArray<UpdatableThing> => {
          const at = environments.find(({ id }) => id === environmentId)?.name;
          if (at === undefined || version === null || state === "Left") {
            return [];
          }
          const text = system === "windows" ? `& "$HOME\\.loft\\bin\\loft.exe" update` : "~/.loft/bin/loft update";
          return [
            {
              id: environmentId,
              name: "Loft Link",
              at,
              version,
              newer: update?.version,
              place: { page: "environments", row: environmentId },
              doing:
                update?.isAsked !== true
                  ? undefined
                  : state === "Connected"
                    ? { _tag: "Going", step: "Updating", part: null }
                    : { _tag: "Later", when: "Installs when the computer is back, if that's within a day" },
              problem: update?.problem ?? undefined,
              update:
                update?.by === "Command"
                  ? { _tag: "Command", text }
                  : update?.by === "Connecting"
                    ? { _tag: "Look" }
                    : // Whichever server it is connected to hears of it.
                      () => Effect.andThen(ask(store.askUpdate(environmentId)), changes.tell("computers")),
            },
          ];
        },
      );
    }),
  } satisfies KindOfThings;
});

/** The programs that Loft has installed for providers. Only their makers have tried a newer one. */
const harnesses = Effect.gen(function* () {
  const own = yield* Harnesses;
  const engines = yield* Engines;
  return {
    id: HARNESSES,
    title: "Harnesses",
    all: Effect.map(own.updates, (all) =>
      all.map(({ name, title, at, version, newer, notes, release, engine, update }): UpdatableThing => ({
        id: name,
        name: title,
        at,
        version,
        newer,
        notes,
        release,
        isUntested: true,
        place: { page: "models", row: name },
        agents: engines.atWork(engine),
        update,
      })),
    ),
    check: own.check,
  } satisfies KindOfThings;
});

/** What Loft has among the updates itself. */
export const OwnThingsLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const all = yield* AllUpdates;
    yield* all.add(yield* itself);
    yield* all.add(yield* links);
    yield* all.add(yield* harnesses);
    yield* all.add((yield* TemplateImages).updates);
  }),
);
