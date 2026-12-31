import { makeAdded } from "@loft/plugin/Opening";
import type { ChatEvent, MessageCreated } from "effect/chat/ChatEvent";
import * as ChatHandler from "effect/chat/ChatHandler";
import * as ChatInteraction from "effect/chat/ChatInteraction";
import * as ChatThread from "effect/chat/ChatThread";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { ChatChanges, Connections } from "../contract/Connections.ts";
import type { ChatConnection, MovedChannel } from "../contract/Connections.ts";

/** In the place of the chats of Loft: takes what connections hear, and has no rules of its own. */
export const makePlainChats = () => {
  const heard: Array<ChatEvent> = [];
  const changed: Array<{ readonly event: MessageCreated; readonly at: string | undefined }> = [];
  const moved: Array<MovedChannel> = [];
  const pressed: Array<ChatInteraction.Interaction> = [];
  const now = {
    accepts: true,
    refused: 0,
    /** Before it takes an event. */
    first: Effect.void,
    connections: [] as ReadonlyArray<ChatConnection>,
    /** Those that it knows something of. */
    channels: [] as ReadonlyArray<MovedChannel["from"]>,
  };
  const handlers = Layer.mergeAll(
    Layer.succeed(ChatChanges, {
      changed: (event, at) => Effect.sync(() => void changed.push({ event, at })),
      deleted: (event) => Effect.sync(() => void changed.push({ event, at: undefined })),
      channels: Effect.sync(() => now.channels),
      moved: (channel) =>
        Effect.sync(() => {
          moved.push(channel);
          now.channels = now.channels.map((one) => (ChatThread.equals(one, channel.from) ? channel.to : one));
        }),
    }),
    ChatHandler.layer((event) =>
      Effect.suspend(() => {
        if (!now.accepts) {
          now.refused += 1;
          return Effect.fail(new ChatHandler.NotAccepted({}));
        }
        return Effect.andThen(
          now.first,
          Effect.sync(() => {
            heard.push(event);
          }),
        );
      }),
    ),
    Layer.succeed(
      ChatInteraction.Handler,
      ChatInteraction.Handler.of({
        click: (event) =>
          Effect.sync(() => {
            pressed.push(event);
            return ChatInteraction.ack;
          }),
        submit: () => Effect.succeed(ChatInteraction.close),
        command: () => Effect.succeed(ChatInteraction.ack),
        refused: () => Effect.void,
      }),
    ),
  );
  const layer = Layer.effect(
    Connections,
    Effect.gen(function* () {
      const { add, changes } = yield* makeAdded<ChatConnection>();
      const listening = yield* FiberMap.make<ChatConnection>();
      yield* changes.pipe(
        Stream.runForEach(
          Effect.fnUntraced(function* (there) {
            const all = there.map(({ thing }) => thing);
            now.connections = all;
            for (const [one] of listening) {
              yield* all.includes(one) ? Effect.void : FiberMap.remove(listening, one);
            }
            for (const one of all) {
              yield* FiberMap.run(listening, one, one.listen.pipe(Effect.scoped, Effect.provide(handlers)), {
                onlyIfMissing: true,
              });
            }
          }),
        ),
        Effect.forkScoped,
      );
      return { add };
    }),
  );
  return { layer, heard, changed, moved, pressed, now };
};
