import type { CallId } from "@loft/domain/CallId";
import { LOFT, SubscriptionId } from "@loft/domain/Subscription";
import type { EndReason, NewSubscription, Subscription } from "@loft/domain/Subscription";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";

import { change as changeRows, idOf, ThreadRows } from "../history/ThreadRowsTest.ts";
import type { Mark } from "../history/Mark.ts";
import { SubscriptionStore } from "./SubscriptionStore.ts";
import type { Hook, Kept } from "./SubscriptionStore.ts";

interface Row extends Omit<Kept, "projectId"> {
  readonly createdAt: number;
  readonly events: number;
  readonly lastEventAt: number | null;
  readonly ended: { readonly at: number; readonly reason: EndReason; readonly detail: string | null } | undefined;
  readonly failing: { readonly message: string; readonly since: number } | undefined;
  readonly sealed: Uint8Array | null;
}

const now = Clock.currentTimeMillis;
const SHOWN_FOR = Duration.toMillis(Duration.days(7));
/** A failure that is over sooner is no problem for a person, unless nobody has heard from the server yet. */
const PASSES_WITHIN = Duration.toMillis(Duration.minutes(1));
const isActive = ({ ended }: Row) => ended === undefined;
const WITHOUT_HOOK = { sealed: null, hookId: null, hookUntil: null };

const shownOf = (
  { id, threadId, server, event, arguments: input, note, until, callId, events, lastEventAt, createdAt, ...row }: Row,
  at: number,
): Subscription => ({
  id,
  threadId,
  server,
  event,
  arguments: input,
  note,
  until,
  by: callId === null ? "person" : "agent",
  events,
  lastEventAt,
  createdAt,
  state: row.ended === undefined ? { _tag: "Active" } : { _tag: "Ended", ...row.ended },
  problem:
    row.ended === undefined &&
    row.failing !== undefined &&
    (row.startedAt === null || row.failing.since < at - PASSES_WITHIN)
      ? row.failing
      : null,
});

/** `SubscriptionStore` in memory, for the threads that are there. It has no broken rows. */
export const SubscriptionStoreTest = Layer.effect(
  SubscriptionStore,
  Effect.map(ThreadRows, ({ threads, notes, next }) => {
    const rows = new Map<SubscriptionId, Row>();
    /** Those of a thread that is gone went with it. In the order in which they were made. */
    const all = (is: (row: Row) => boolean = () => true) =>
      [...rows.values()].filter((row) => threads.has(row.threadId) && is(row));
    const keptOf = (row: Row): ReadonlyArray<Kept> => {
      const projectId = threads.get(row.threadId)?.projectId;
      const { id, threadId, server, event, arguments: input, note, until, startedAt } = row;
      const { cursor, hookKey, hookId, hookUntil, ceiling } = row;
      const hook = { cursor, hookKey, hookId, hookUntil };
      return projectId === undefined
        ? []
        : [
            {
              id,
              threadId,
              projectId,
              server,
              event,
              arguments: input,
              note,
              until,
              startedAt,
              ...hook,
              ceiling,
              callId: row.callId,
            },
          ];
    };
    const change = (is: (row: Row) => boolean, to: (row: Row) => Partial<Row>) =>
      changeRows(rows, (row) => threads.has(row.threadId) && is(row), to);
    const shown = (is?: (row: Row) => boolean) =>
      Effect.map(now, (at) =>
        all(is)
          .toReversed()
          .map((row) => shownOf(row, at)),
      );
    const kept = (is?: (row: Row) => boolean) => Effect.sync(() => all(is).flatMap(keptOf));
    const isOne = (id: SubscriptionId) => (row: Row) => row.id === id;
    const isOneThatGoesOn = (id: SubscriptionId) => (row: Row) => row.id === id && isActive(row);
    const setNote = (id: SubscriptionId, note: string) => notes.set(id, note);

    return SubscriptionStore.of({
      all: Effect.all({ shown: shown(), kept: kept() }),
      recent: Effect.flatMap(now, (at) => shown(({ ended }) => ended === undefined || ended.at > at - SHOWN_FOR)),
      shown: (id) => Effect.map(shown(isOne(id)), ([one]) => one),
      kept: ({ server, projectId, state }) =>
        kept(
          (row) =>
            (server === undefined || row.server === server) &&
            (projectId === undefined || threads.get(row.threadId)?.projectId === projectId) &&
            (state === undefined || isActive(row)),
        ),
      get: (id) => Effect.map(kept(isOne(id)), ([one]) => one),
      lockProject: ({ threadId, projectId }) => Effect.sync(() => threads.get(threadId)?.projectId === projectId),
      ofHook: (key) =>
        Effect.map(
          kept(({ hookKey }) => hookKey === key),
          ([one]) => one,
        ),
      isSettled: (id) =>
        Effect.sync(() =>
          all(isOne(id))
            .map((row) => row.startedAt !== null || row.failing !== undefined || !isActive(row))
            .at(0),
        ),
      madeBy: (threadId, callId) =>
        Effect.sync(() => all((row) => row.threadId === threadId && row.callId === callId)[0]?.id),
      like: (threadId, { server, event, arguments: input }) =>
        Effect.sync(
          () =>
            all(
              (row) =>
                row.threadId === threadId &&
                row.server === server &&
                row.event === event &&
                Equal.equals(row.arguments, input) &&
                isActive(row),
            )[0]?.id,
        ),
      add: Effect.fnUntraced(function* (
        threadId: ThreadId,
        wanted: NewSubscription,
        made: { readonly callId: CallId | null; readonly ceiling: Mark | null; readonly newId?: string | undefined },
      ) {
        const { callId, ceiling, newId } = made;
        if (!threads.has(threadId) || all((row) => row.threadId === threadId && row.callId === (callId ?? "")).length) {
          return yield* Effect.die(new Error("There is no such thread, or its call has made one already"));
        }
        const id = SubscriptionId.make(newId ?? idOf(next()));
        const at = yield* now;
        rows.set(id, {
          ...wanted,
          ...WITHOUT_HOOK,
          id,
          threadId,
          callId,
          ceiling,
          createdAt: at,
          startedAt: wanted.server === LOFT ? at : null,
          events: 0,
          lastEventAt: null,
          ended: undefined,
          failing: undefined,
          cursor: null,
          hookKey: crypto.randomUUID(),
        });
        setNote(id, wanted.note);
        return id;
      }),
      remove: (id) => Effect.sync(() => void rows.delete(id)),
      change: (id, { note, moreEvents, at, ceiling }) =>
        Effect.sync(() => {
          const changed = change(
            (row) =>
              isOneThatGoesOn(id)(row) &&
              (row.server !== LOFT ||
                row.callId !== null ||
                ((row.until.events === null || row.events + (moreEvents ?? 0) <= row.until.events) &&
                  (row.until.at === null || at === undefined || at <= row.until.at))),
            (row) => ({
              ceiling,
              note: note ?? row.note,
              until: {
                events: moreEvents === undefined ? row.until.events : row.events + moreEvents,
                at: at ?? row.until.at,
              },
            }),
          );
          for (const row of changed) {
            setNote(id, row.note);
          }
          return changed.length > 0;
        }),

      setStarted: (id) =>
        Effect.map(
          now,
          (at) =>
            change(isOneThatGoesOn(id), ({ startedAt }) => ({ startedAt: startedAt ?? at, failing: undefined }))
              .length > 0,
        ),
      isActive: (id) => Effect.sync(() => all(isOneThatGoesOn(id)).length > 0),
      setCursor: (id, cursor) => Effect.sync(() => void change(isOne(id), () => ({ cursor }))),
      count: (id) =>
        Effect.map(now, (lastEventAt) =>
          change(isOneThatGoesOn(id), ({ events }) => ({ events: events + 1, lastEventAt }))
            .map(({ events, until }) => ({ isLast: until.events !== null && events >= until.events }))
            .at(0),
        ),
      end: (id, reason, detail) =>
        Effect.map(now, (at) =>
          change(isOneThatGoesOn(id), () => ({
            ...WITHOUT_HOOK,
            ended: { at, reason, detail },
            failing: undefined,
          }))
            .map(({ startedAt }) => ({ hasStarted: startedAt !== null }))
            .at(0),
        ),
      setFailing: (server, message) =>
        Effect.map(now, (at) => {
          change(
            (row) => row.server === server && isActive(row),
            ({ failing }) => ({ failing: { message, since: failing?.since ?? at } }),
          );
        }),
      setReached: (server) =>
        Effect.sync(() => {
          change(
            (row) => row.server === server && row.startedAt !== null,
            () => ({ failing: undefined }),
          );
        }),

      hook: (key) =>
        Effect.sync(() =>
          all((row) => row.hookKey === key && isActive(row))
            .flatMap(({ event, arguments: input, hookId: id, cursor, sealed, hookUntil: refreshBefore }): Array<Hook> =>
              sealed === null ? [] : [{ event, arguments: input, id, cursor, sealed, refreshBefore }],
            )
            .at(0),
        ),
      putHook: (key, { sealed, id, cursor }) =>
        Effect.sync(() => {
          change(
            (row) => row.hookKey === key && isActive(row),
            () => ({ sealed, hookId: id, hookUntil: null, cursor }),
          );
        }),
      dropHook: (id) =>
        Effect.sync(() => {
          change(
            (row) => row.id === id,
            () => WITHOUT_HOOK,
          );
        }),
      changeHook: (key, { id, cursor, refreshBefore }) =>
        Effect.sync(() => {
          change(
            (row) => row.hookKey === key,
            (row) => ({
              hookId: id === undefined ? row.hookId : id,
              cursor: cursor === undefined ? row.cursor : cursor,
              hookUntil: refreshBefore === undefined ? row.hookUntil : refreshBefore,
            }),
          );
        }),
    });
  }),
);
