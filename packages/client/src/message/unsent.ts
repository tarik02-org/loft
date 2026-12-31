import { SendMessage, ThreadId } from "@loft/domain/Thread";
import { onEnded } from "@loft/utils/ending";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createStore, useStore } from "zustand";

import { here } from "#/connection/place.ts";
import { MessageDraft } from "#/message/drafts.ts";
import { hasValue } from "#/queries/threads.ts";
import * as RowId from "#/timeline/rowId.ts";

// Messages that the server has not taken yet. They are on this device until it has, so that they go also after the app
// was closed. One may be sent twice then, also by two pages: by its ID the server takes it once.

const PREFIX = "loft/unsent/";
const Unsent = Schema.Struct({
  threadId: ThreadId,
  newId: Schema.String,
  message: SendMessage,
  /** What the field had, for when the server refuses it. */
  written: MessageDraft,
  /** The last position that the thread had then, and whether its agent was at work. */
  after: Schema.Finite,
  isSteer: Schema.Boolean,
  at: Schema.Finite,
});
export type Unsent = typeof Unsent.Type;
const UnsentText = Schema.fromJsonString(Unsent);
const decode = Schema.decodeUnknownOption(UnsentText);
const encode = Schema.encodeSync(UnsentText);

const device = Effect.map(here, (place) => place.device);
const keys = Effect.map(device, (kept) => kept.keys().filter((key) => key.startsWith(PREFIX)));

/** The rows of those that this page is about to send. */
const going = createStore<ReadonlySet<string>>(() => new Set());
export const useUnsent = (): ReadonlySet<string> => useStore(going);

/** It goes: once it is known what came of that, it is not on this device any more. */
export const goes =
  ({ newId }: Unsent) =>
  <A, E, R>(sending: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.flatMap(device, ({ remove }) => {
      const row = RowId.sent(newId);
      going.setState((rows) => new Set([...rows, row]), true);
      return onEnded(() => {
        going.setState((rows) => new Set([...rows].filter((one) => one !== row)), true);
        remove(PREFIX + newId);
      })(sending);
    });

/** Keeps one while it is sent. One with a secret is not kept. */
export const whileUnsent =
  (unsent: Unsent) =>
  <A, E, R>(sending: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    hasValue(unsent.message)
      ? sending
      : Effect.andThen(
          // Where there is no room, it waits for as long as the page is there.
          Effect.flatMap(device, ({ set }) =>
            Effect.ignore(Effect.try(() => set(PREFIX + unsent.newId, encode(unsent)))),
          ),
          goes(unsent)(sending),
        );

/** What pages before this one could not send. */
export const leftUnsent = Effect.gen(function* () {
  const { get } = yield* device;
  return (yield* keys)
    .flatMap((key) => Option.toArray(decode(get(key))))
    .filter(({ newId }) => !going.getState().has(RowId.sent(newId)))
    .toSorted((one, other) => one.at - other.at);
});

/** For when somebody signs out. */
export const forgetUnsent: Effect.Effect<void> = Effect.gen(function* () {
  const { remove } = yield* device;
  (yield* keys).forEach(remove);
});
