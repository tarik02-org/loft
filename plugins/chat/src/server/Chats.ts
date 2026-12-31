import type { ConnectionStatus } from "@loft/domain/ConnectionStatus";
import type { ThreadId } from "@loft/domain/Thread";
import { Self } from "@loft/plugin/Self";
import { Threads } from "@loft/plugin/server/Threads";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { ConnectionId } from "../contract/Chat.ts";
import { TOPICS } from "../topics.ts";
import { makeAsking } from "./asking.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { makeWritingBack } from "./away.ts";
import { makeBundling } from "./bundling.ts";
import { makeChanging } from "./changing.ts";
import { makeDeciding } from "./deciding.ts";
import { makeFirstPlaces } from "./firstPlaces.ts";
import { makeGroups } from "./groups.ts";
import { makeHanding } from "./handing.ts";
import { makeHearing } from "./hearing.ts";
import { makeKnown } from "./known.ts";
import { makeLinking } from "./linking.ts";
import { makeListening, outgoingOf } from "./listening.ts";
import { makeFetching } from "./fetching.ts";
import { makeMissed } from "./missed.ts";
import { makeNotifying } from "./notifying.ts";
import { makeRenaming } from "./renaming.ts";
import { makeReporting } from "./reporting.ts";
import { makeSending } from "./sending.ts";
import { makeSpeaking } from "./speaking.ts";
import { makeTaking } from "./taking.ts";
import type { Begun } from "./telling.ts";

type Listening = Effect.Success<ReturnType<typeof makeListening>>;

const CONNECTING: ConnectionStatus = { state: { _tag: "Busy", says: "Connecting" }, facts: [] };

export const makeChats = Effect.fn("makeChats")(function* () {
  const { tell } = yield* Self;
  const threads = yield* Threads;
  const tellConnections = tell(TOPICS.connections);
  const statuses = new Map<ConnectionId, ConnectionStatus>();
  /** Those there are and that are on. It is asked only by what runs once all is made. */
  const connections = Effect.suspend((): Effect.Effect<ReadonlyArray<ChatConnection>> => listening.all);

  const linking = yield* makeLinking();
  const deciding = yield* makeDeciding();
  const groups = yield* makeGroups();
  const asking = yield* makeAsking({ connections });
  const { placesOf, prepare, within, openOwners, isWithin } = yield* makeFirstPlaces({ connections, deciding });
  const notifying = yield* makeNotifying({ isAskedIn: asking.isAskedIn, isWithin });
  const speaking = yield* makeSpeaking({ connections, outgoing: outgoingOf, placesOf });
  const taking = yield* makeTaking({
    connections,
    deciding,
    tell: speaking.stir,
  });
  const bundling = yield* makeBundling({
    connections,
    deciding,
    tell: speaking.stir,
  });
  const handing = yield* makeHanding({ connections, deciding, tell: speaking.stir });
  const writingBack = yield* makeWritingBack(connections);
  const reporting = yield* makeReporting({ connections, deciding });
  const { heard } = yield* makeHearing({
    linking,
    deciding,
    // Whoever is new is asked anew.
    linked: Effect.andThen(tellConnections, groups.stir),
    stir: taking.stir,
    bundled: bundling.stir,
  });
  const readMissed = yield* makeMissed((connection, event) =>
    Effect.provide(heard(connection, event), outgoingOf(connection)),
  );
  const changing = yield* makeChanging({ stir: taking.stir });
  const renaming = yield* makeRenaming({ groups, stir: taking.stir });
  const listening: Listening = yield* makeListening({
    heard,
    changes: (connection) => ({ ...changing(connection), ...renaming(connection) }),
    pressed: (connection, event) =>
      Effect.flatMap(groups.pressed(connection, event), (isDone) =>
        isDone ? Effect.void : asking.pressed(connection, event),
      ),
    beside: (connection) =>
      Effect.all(
        [
          readMissed(connection),
          groups.follow(connection),
          notifying.follow(connection),
          connection.status.pipe(
            Stream.runForEach((status) =>
              Effect.andThen(
                Effect.sync(() => statuses.set(connection.id, status)),
                tellConnections,
              ),
            ),
          ),
        ],
        { concurrency: "unbounded", discard: true },
      ),
  });
  // What waited for a connection goes on with it.
  const come = listening.changes.pipe(
    Stream.runForEach(() => Effect.all([tellConnections, taking.stir, asking.stir, speaking.stir], { discard: true })),
  );
  const isAtWork = (id: ThreadId) =>
    threads.get(id).pipe(
      Effect.map(({ state }) => state === "running"),
      Effect.catchTag("NotFound", () => Effect.succeed(false)),
    );
  /** The places of a thread whose agent is about to begin, with those where it may write first. */
  const placesFor = Effect.fnUntraced(function* (id: ThreadId) {
    const { places, hasNew } = yield* prepare(id);
    // Else it is told of as its agent begins.
    yield* hasNew && (yield* isAtWork(id)) ? speaking.begin(id) : Effect.void;
    return places;
  });
  yield* Effect.forkScoped(taking.work);
  yield* Effect.forkScoped(bundling.work);
  yield* Effect.forkScoped(reporting.work);
  yield* Effect.forkScoped(speaking.work);
  yield* Effect.forkScoped(asking.work);
  yield* Effect.forkScoped(come);

  return {
    add: listening.add,
    connections,
    known: listening.known,
    statusOf: (id: ConnectionId) => statuses.get(id) ?? CONNECTING,
    link: linking.begin,
    asksOf: asking.asksOf,
    knownIn: yield* makeKnown(listening.known),
    handing,
    filesOf: yield* makeFetching(connections),
    reporting,
    files: yield* makeSending({ connections, outgoing: outgoingOf, placesFor }),
    writingBack,
    groups,
    placesFor,
    /** Lets a thread write in the chat that the owner has there with the bot alone, in the turn that it is in. */
    openOwners: Effect.fnUntraced(function* (id: ThreadId, connection: ChatConnection, turn: Begun) {
      const name = yield* openOwners(id, connection, turn);
      yield* name === undefined ? Effect.void : speaking.begin(id);
      return name;
    }),
    within,
  };
});

/** All that the plugin does between places outside and threads. */
export class Chats extends Context.Service<Chats, Effect.Success<ReturnType<typeof makeChats>>>()("chat/Chats") {}
export const ChatsLive = Layer.effect(Chats, makeChats());
