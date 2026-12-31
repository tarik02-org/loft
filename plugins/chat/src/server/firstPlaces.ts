import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import * as Effect from "effect/Effect";

import type { ConnectionId } from "../contract/Chat.ts";
import type { ChatConnection } from "../contract/Connections.ts";
import { freeName } from "../names.ts";
import type { Fields, Rule } from "../rules.ts";
import { makeBringing } from "./bringing.ts";
import { ChatStore } from "./ChatStore.ts";
import type { Deciding } from "./deciding.ts";
import type { StoredOwner } from "./store/owners.ts";
import { threadAt } from "./store/ties.ts";
import type { Tie } from "./store/ties.ts";
import type { Begun } from "./telling.ts";

interface FirstPlacesOptions {
  readonly connections: Effect.Effect<ReadonlyArray<ChatConnection>>;
  readonly deciding: Pick<Deciding, "channelRules">;
}
/** A place of a thread as things are now. */
export interface OpenPlace extends Tie {
  /** Whether nobody but the person themselves reads there: what a thread says is theirs to read in any case. */
  readonly isOwners: boolean;
  /**
   * Set for the owner's chat, and for a place below a message there, where the thread neither has that chat nor may write
   * first in it by a rule: it may in turns in which the owner wants that, and in those that are from there.
   */
  readonly isOnAsk: boolean;
}
interface Given {
  readonly connection: ChatConnection;
  readonly place: string;
  readonly isDirect: boolean;
}
type Writers = NonNullable<Fields["writesFirst"]>;

const writersOf = ({ says }: Rule): Writers | undefined => says.writesFirst ?? undefined;
/** Of which place a rule says that somebody writes there first: a channel, or the owner's own chat with the bot. */
const placeOfRule = ({ about }: Rule, { direct }: StoredOwner): string | undefined =>
  about._tag === "Place" ? about.place : about._tag === "Kind" && about.kind === "owner" ? direct : undefined;

/** What people and agents call the chat of the owner. */
const ownersOf = ({ serviceName }: ChatConnection) => ({ name: serviceName, wanted: "direct" });

const isGiven = (given: ReadonlyArray<Given>, tie: Tie) =>
  !tie.isFirst || given.some(({ connection: { id }, place }) => id === tie.connectionId && place === tie.place);

/** The places where a thread may write though nobody there has asked for it, as the person has said it in the rules. */
export const makeFirstPlaces = Effect.fn("makeFirstPlaces")(function* ({ connections, deciding }: FirstPlacesOptions) {
  const store = yield* ChatStore;
  const projects = yield* Projects;
  const threads = yield* Threads;
  const atomically = yield* makeAtomically;
  const { endOf } = yield* makeBringing();

  /** A project with those that it is inside of, and the zone that it is in. */
  const lineOf = Effect.fnUntraced(function* (id: ProjectId) {
    const all = new Map((yield* projects.list).map((one) => [one.id, one]));
    const line: Array<ProjectId> = [];
    for (let next = all.get(id); next !== undefined && !line.includes(next.id);) {
      line.push(next.id);
      next = next.parentId === null ? undefined : all.get(next.parentId);
    }
    return { line, zoneId: all.get(id)?.zoneId };
  });
  const zoneOf = (id: ThreadId) =>
    threads.get(id).pipe(
      Effect.flatMap(({ projectId }) => lineOf(projectId)),
      Effect.map(({ zoneId }) => zoneId),
      Effect.catchTag("NotFound", () => Effect.undefined),
    );
  const isMeant = Effect.fnUntraced(function* (writers: Writers, { id, projectId }: Thread, zoneId: ZoneId) {
    if (writers._tag === "Thread" && writers.threadId !== id) {
      return false;
    }
    const its = yield* lineOf(projectId);
    return its.zoneId === zoneId && (writers._tag === "Thread" || its.line.includes(writers.projectId));
  });

  const givenTo = Effect.fnUntraced(
    function* (threadId: ThreadId) {
      const given: Array<Given> = [];
      for (const connection of yield* connections) {
        const rules = (yield* ask(store.rules.of(connection.id))).filter((rule) => writersOf(rule) !== undefined);
        const owner = rules.length === 0 ? undefined : yield* ask(store.owners.of(connection.id));
        if (owner === undefined) {
          continue;
        }
        const thread = yield* threads.get(threadId);
        for (const rule of thread.parent === null ? rules : []) {
          const place = placeOfRule(rule, owner);
          const writers = writersOf(rule);
          if (place !== undefined && writers !== undefined && (yield* isMeant(writers, thread, connection.zoneId))) {
            given.push({ connection, place, isDirect: place === owner.direct });
          }
        }
      }
      return given;
    },
    Effect.catchTag("NotFound", () => Effect.succeed([])),
  );

  /** Those of a thread where it may write, all or at times, as things are now. */
  const opened = Effect.fnUntraced(function* (
    threadId: ThreadId,
    ties: ReadonlyArray<Tie>,
    given: ReadonlyArray<Given>,
  ) {
    const all = yield* connections;
    const zoneId = ties.every((tie) => isGiven(given, tie)) ? undefined : yield* zoneOf(threadId);
    const places = yield* Effect.forEach(ties, (tie) =>
      Effect.gen(function* () {
        const owner = yield* ask(store.owners.of(tie.connectionId));
        const connection = all.find(({ id }) => id === tie.connectionId);
        const alone =
          connection === undefined
            ? null
            : yield* Effect.orElseSucceed(connection.aloneWith(threadAt(tie.place)), () => null);
        const isOwners = owner !== undefined && (tie.place === owner.direct || alone === owner.userId);
        const hasDirect =
          ties.some((one) => !one.isFirst && one.connectionId === tie.connectionId && one.place === owner?.direct) ||
          given.some(({ connection: { id }, isDirect }) => id === tie.connectionId && isDirect);
        const isOnAsk = tie.isFirst ? !isGiven(given, tie) : isOwners && !hasDirect;
        return tie.isFirst && isOnAsk && !(isOwners && connection?.zoneId === zoneId)
          ? []
          : [{ ...tie, isOwners, isOnAsk } satisfies OpenPlace];
      }),
    );
    return places.flat();
  });

  /** Gives a thread places where it may write first, with names for them. What it has said until now was for nobody there. */
  const addFirst = Effect.fnUntraced(function* (
    threadId: ThreadId,
    named: ReadonlyArray<{
      readonly connectionId: ConnectionId;
      readonly place: string;
      readonly called: { readonly name: string; readonly wanted: string };
    }>,
    turn?: Begun,
  ) {
    const isNew = (yield* ask(store.talks.get(threadId))) === undefined;
    const from = isNew ? yield* Effect.orElseSucceed(endOf(threadId), () => null) : null;
    yield* Effect.gen(function* () {
      for (const { connectionId, place, called } of named) {
        const names = (yield* store.ties.ofThread(threadId)).map(({ name }) => name);
        const name = freeName(called.wanted, names);
        yield* store.ties.addFirst({ connectionId, channel: place, threadId, name, called: called.name });
      }
      yield* store.talks.add(threadId, from);
      // Who has begun the turn stands before that place, and is not read again.
      yield* from !== null && turn !== undefined ? store.talks.told(threadId, from, turn) : Effect.void;
    }).pipe(atomically, orDieAway);
  });

  return {
    /** All places of a thread, those where it may write first as the rules are now. */
    placesOf: Effect.fnUntraced(function* (threadId: ThreadId) {
      const ties = yield* ask(store.ties.ofThread(threadId));
      const given = ties.length === 0 ? [] : yield* givenTo(threadId);
      return yield* opened(threadId, ties, given);
    }),
    /** The same, with names for those that are new. Answers too whether there are any, so that the thread is to be told of. */
    prepare: Effect.fnUntraced(function* (threadId: ThreadId) {
      const given = yield* givenTo(threadId);
      const known = yield* ask(store.ties.ofThread(threadId));
      const missing = given.filter(
        ({ connection: { id }, place }) =>
          !known.some((tie) => tie.isFirst && tie.connectionId === id && tie.place === place),
      );
      if (missing.length === 0) {
        return { places: yield* opened(threadId, known, given), hasNew: false };
      }
      const named = yield* Effect.forEach(missing, ({ connection, place, isDirect }) =>
        Effect.map(
          isDirect
            ? Effect.succeed(ownersOf(connection))
            : Effect.map(deciding.channelRules(connection, threadAt(place)), ({ called }) => called),
          (called) => ({ connectionId: connection.id, place, called }),
        ),
      );
      yield* addFirst(threadId, named);
      const now = yield* ask(store.ties.ofThread(threadId));
      return { places: yield* opened(threadId, now, given), hasNew: true };
    }),
    /**
     * Gives a thread the chat with the owner there, which it may write to in this turn. Answers what its agent calls that;
     * nothing if nobody has linked an account.
     */
    openOwners: Effect.fnUntraced(function* (threadId: ThreadId, connection: ChatConnection, turn: Begun) {
      const owner = yield* ask(store.owners.of(connection.id));
      if (owner === undefined) {
        return undefined;
      }
      const its = Effect.map(ask(store.ties.ofThread(threadId)), (all) =>
        all.find((tie) => tie.connectionId === connection.id && tie.place === owner.direct),
      );
      const known = yield* its;
      if (known !== undefined) {
        return known.name;
      }
      yield* addFirst(
        threadId,
        [{ connectionId: connection.id, place: owner.direct, called: ownersOf(connection) }],
        turn,
      );
      return (yield* its)?.name;
    }),
    isWithin: Effect.fnUntraced(function* (id: ConnectionId, threadId: ThreadId) {
      const connection = (yield* connections).find((one) => one.id === id);
      return connection !== undefined && connection.zoneId === (yield* zoneOf(threadId));
    }),
    /** The connections that threads of a project may be given places of, for who says how that is done. */
    within: Effect.fnUntraced(function* (projectId: ProjectId) {
      const all = yield* connections;
      // It is asked before each message, also where there is no chat at all.
      if (all.length === 0) {
        return [];
      }
      const { zoneId } = yield* lineOf(projectId);
      return all.filter((one) => one.zoneId === zoneId);
    }),
  };
});
export type FirstPlaces = Effect.Success<ReturnType<typeof makeFirstPlaces>>;
