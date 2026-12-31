import * as Effect from "effect/Effect";

import { TelegramRpcs } from "../TelegramRpcs.ts";
import { Bots } from "./Bots.ts";
import { GroupStore } from "./GroupStore.ts";

/** What the app is answered. */
export const handlers = TelegramRpcs.toLayer(
  Effect.gen(function* () {
    const { shown, save, remove } = yield* Bots;
    const groups = yield* GroupStore;
    return TelegramRpcs.of({
      bots: () => shown,
      save: (wanted) => save(wanted),
      remove: ({ id }) => remove(id),
      groups: ({ id }) => groups.shown(id),
      forget: ({ id, chatId }) => groups.forget(id, chatId),
    });
  }),
);
