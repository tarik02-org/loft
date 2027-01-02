import type { PluginId } from "@loft/domain/Plugin";
import { makeAdded } from "@loft/plugin/Opening";
import type { Added } from "@loft/plugin/Opening";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Pause from "@loft/utils/Pause";
import * as Chat from "effect/chat/Chat";
import { Registry } from "effect/chat/ChatAdapter";
import * as ChatHandler from "effect/chat/ChatHandler";
import type { ChatEvent } from "effect/chat/ChatEvent";
import * as ChatInteraction from "effect/chat/ChatInteraction";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { ConnectionId } from "../contract/Chat.ts";
import { ChatChanges } from "../contract/Connections.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { makeIsOff } from "./off.ts";

/** After what a service should have outlasted by itself. */
const AGAIN = Pause.growing({ first: "1 second", longest: "1 minute" });

/** What is done with all that connections hear. */
interface Hearing {
  /** Runs beside each connection, for as long as it is there. */
  readonly beside: (connection: ChatConnection) => Effect.Effect<void>;
  /** Once this has succeeded, the event is stored, and may come again without a harm. */
  readonly heard: (
    connection: ChatConnection,
    event: ChatEvent,
  ) => Effect.Effect<void, ChatHandler.NotAccepted, Chat.Chat | Registry>;
  readonly changes: (connection: ChatConnection) => ChatChanges["Service"];
  readonly pressed: (
    connection: ChatConnection,
    event: ChatInteraction.ButtonClicked | ChatInteraction.SelectChanged,
  ) => Effect.Effect<void, never, Chat.Chat | Registry>;
}

const nameOf = (by: PluginId, id: ConnectionId): Effect.Effect<void> =>
  id.startsWith(`${by}:`)
    ? Effect.void
    : Effect.die(new Error(`The connection "${id}" has to be called by its plugin, "${by}:…"`));

/** What sends to a connection. */
export const outgoingOf = ({ adapter }: ChatConnection) =>
  Layer.provideMerge(
    Layer.effectDiscard(Effect.flatMap(Registry, (registry) => registry.register(adapter))),
    Chat.layer,
  );

/** Hears each connection for as long as it is there and nobody has turned it off. */
export const makeListening = Effect.fn("makeListening")(function* ({
  heard,
  changes: changesOf,
  pressed,
  beside,
}: Hearing) {
  const { add, all, changes: added } = yield* makeAdded<ChatConnection>();
  const turnedOff = yield* TurnedOff;
  const isOff = yield* makeIsOff();
  const thoseOn = (there: ReadonlyArray<Added<ChatConnection>>) =>
    Effect.filter(there, ({ thing }) => Effect.map(isOff(thing.id), (off) => !off));
  const changes = Stream.zipLatestWith(added, turnedOff.changes, (there) => there).pipe(Stream.mapEffect(thoseOn));
  const listening = yield* FiberMap.make<Added<ChatConnection>>();

  const hear = Effect.fnUntraced(function* (connection: ChatConnection) {
    const outgoing = yield* Layer.build(outgoingOf(connection));
    const incoming = yield* Layer.build(
      ChatHandler.layer((event) => Effect.provideContext(heard(connection, event), outgoing)),
    );

    // Nothing here opens a form, so a press needs no other answer.
    const click: ChatInteraction.Handler["Service"]["click"] = Effect.fn("Handler.click")((event) =>
      Effect.as(Effect.provideContext(pressed(connection, event), outgoing), ChatInteraction.ack),
    );

    const submit = Effect.fnUntraced(function* () {
      return yield* Effect.succeed(ChatInteraction.close);
    });

    const command = Effect.fnUntraced(function* () {
      return yield* Effect.succeed(ChatInteraction.ack);
    });

    const refused: ChatInteraction.Handler["Service"]["refused"] = Effect.fn("Handler.refused")((_event, error) =>
      Effect.logWarning("A service refused the answer to a press", { error }),
    );

    const pressing = ChatInteraction.Handler.of({ click, submit, command, refused });
    yield* Effect.forkScoped(beside(connection));
    return yield* connection.listen.pipe(
      Effect.scoped,
      Effect.tapError((error) => Effect.logWarning("A chat is not heard, and is tried again", { error })),
      Effect.retry(AGAIN),
      Effect.provideContext(incoming),
      Effect.provideService(ChatInteraction.Handler, pressing),
      Effect.provideService(ChatChanges, changesOf(connection)),
    );
  }, Effect.scoped);
  /** One that breaks takes none of the others along. */
  const hearing = (connection: ChatConnection) =>
    hear(connection).pipe(
      Effect.catchDefect((defect) => Effect.logError("A chat is not heard any more", { defect })),
      Effect.annotateLogs({ table: "connections", row: connection.id }),
    );

  yield* changes.pipe(
    Stream.runForEach(
      Effect.fnUntraced(function* (there) {
        for (const [one] of listening) {
          yield* there.includes(one) ? Effect.void : FiberMap.remove(listening, one);
        }
        for (const one of there) {
          yield* FiberMap.run(listening, one, hearing(one.thing), { onlyIfMissing: true });
        }
      }),
    ),
    Effect.forkScoped,
  );

  return {
    add: ((connection, self) =>
      Effect.andThen(nameOf(self.id, connection.id), add(connection, self))) satisfies typeof add,
    /** Those that are heard and spoken to. */
    all: Effect.map(Effect.flatMap(all, thoseOn), (there) => there.map(({ thing }) => thing)),
    /** With those that are turned off. */
    known: Effect.map(all, (there) => there.map(({ thing }) => thing)),
    changes,
  };
});
