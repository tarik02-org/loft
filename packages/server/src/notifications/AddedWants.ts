import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { makeAdded } from "@loft/plugin/Opening";
import type { PluginWant, Wants, WantsOfPlugin } from "@loft/plugin/server/Wants";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Changes } from "../changes/Changes.ts";
import { NotificationStore } from "./NotificationStore.ts";
import { NotificationStoreLive } from "./NotificationStoreLive.ts";

/** What the plugins that run now want the person for. Plugins are there before the notifications. */
export class AddedWants extends Context.Service<
  AddedWants,
  Wants["Service"] & {
    /** Of all of them, by names that no two have. */
    readonly of: (id: ThreadId) => Effect.Effect<ReadonlyArray<PluginWant>>;
  }
>()("@loft/server/notifications/AddedWants") {}

export const makeAddedWants = Effect.gen(function* () {
  const store = yield* NotificationStore;
  const changes = yield* Changes;
  const { add, all } = yield* makeAdded<WantsOfPlugin>();
  return AddedWants.of({
    add,
    changed: Effect.fn("AddedWants.changed")(function* (id) {
      yield* ask(store.putOff(id, 0));
      yield* changes.tell("waits");
    }),
    of: Effect.fn("AddedWants.of")(function* (id) {
      const wants = yield* Effect.forEach(yield* all, ({ by, thing }) =>
        Effect.suspend(() => thing.of(id)).pipe(
          Effect.map((some) => some.map((one) => ({ ...one, id: `${by}:${one.id}` }))),
          Effect.catchDefect((defect) =>
            Effect.as(Effect.logError("What a plugin wants the person for is not known", { plugin: by, defect }), []),
          ),
        ),
      );
      return wants.flat();
    }),
  });
});

export const AddedWantsLive = Layer.effect(AddedWants, makeAddedWants).pipe(Layer.provide(NotificationStoreLive));
