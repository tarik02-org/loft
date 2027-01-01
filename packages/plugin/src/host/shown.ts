import type { PluginId } from "@loft/domain/Plugin";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { createStore } from "zustand";

import { OtherHalf } from "../client/OtherHalf.ts";
import type { Plugin } from "../Plugin.ts";
import { Self } from "../Self.ts";
import type { Contributed } from "./contributed.ts";
import { makeOpenings } from "./openings.ts";
import { runPlugins } from "./runPlugins.ts";

const NOTHING: ReadonlyArray<Contributed> = [];
/** All come as files, once it is known which run. */
const NOT_YET: ReadonlyArray<Plugin> = [];

/** What takes the halves of plugins as they come and go. */
export interface Runner {
  readonly install: (plugin: Plugin) => Effect.Effect<void>;
  readonly remove: (id: PluginId, failed?: string) => Effect.Effect<void>;
}

/** The halves of plugins where Loft is drawn, and what they add there. */
export const makeShown = ({
  otherHalfOf,
  follow,
}: {
  /** How a half talks to the one in the server. */
  readonly otherHalfOf: (id: PluginId) => OtherHalf["Service"];
  /** Says for as long as it goes on which plugins are to run, and has their halves installed before that. */
  readonly follow: (
    want: (ids: ReadonlySet<PluginId>) => Effect.Effect<void>,
    runner: Runner,
  ) => Effect.Effect<void, never, Scope.Scope>;
}) => {
  const contributed = createStore(() => NOTHING);
  const notStarted = createStore<ReadonlyMap<PluginId, string>>(() => new Map());
  const here = createStore(() => false);

  /** What they have added by now. While several start, it is shown once all of them have, or lists would grow by each. */
  let now = NOTHING;
  let areStarting = false;
  const change = (next: ReadonlyArray<Contributed>) => {
    now = next;
    if (!areStarting) {
      contributed.setState(now, true);
    }
  };
  const take = (added: Contributed) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        change([...now, added]);
      }),
      () =>
        Effect.sync(() => {
          change(now.filter((one) => one !== added));
        }),
    );
  const showingOnce = <A, E, R>(start: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        areStarting = true;
      }),
      () => start,
      () =>
        Effect.sync(() => {
          areStarting = false;
          change(now);
        }),
    );
  const openings = makeOpenings(take);

  /** Runs them until its scope closes. Then nothing of them is left. */
  const run = Effect.gen(function* () {
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        change(NOTHING);
        here.setState(false, true);
      }),
    );
    const { want, install, remove, infos } = yield* runPlugins({
      plugins: NOT_YET,
      hostOf: ({ id, name }) =>
        openings.pipe(
          Context.add(Self, { id, name, tell: () => Effect.void }),
          Context.add(OtherHalf, otherHalfOf(id)),
        ),
    });
    const notLoaded = new Map<PluginId, string>();
    yield* follow(
      Effect.fnUntraced(function* (ids) {
        yield* showingOnce(want(ids));
        const failed = new Map([...notLoaded].filter(([id]) => ids.has(id)));
        for (const { id, state } of yield* SubscriptionRef.get(infos)) {
          if (state._tag === "Broken") {
            failed.set(id, state.detail);
          }
        }
        notStarted.setState(failed, true);
        here.setState(true, true);
      }),
      {
        install: (plugin) => Effect.tap(install(plugin), () => Effect.sync(() => notLoaded.delete(plugin.id))),
        remove: Effect.fnUntraced(function* (id, failed) {
          yield* remove(id);
          if (failed === undefined) {
            notLoaded.delete(id);
          } else {
            notLoaded.set(id, failed);
          }
        }),
      },
    );
  });

  return {
    /** What plugins show now. */
    contributed,
    /** Why the half here did not start, of those where that is so. The server knows only of its own. */
    notStarted,
    /** Whether those that run in the server have started here too, for what looks different without them. */
    here,
    run,
  };
};
