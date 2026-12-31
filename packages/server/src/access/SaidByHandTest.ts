import { ByHandId } from "@loft/domain/ByHand";
import type { ByHand } from "@loft/domain/ByHand";
import type { Saying } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";

import { SaidByHand } from "./SaidByHand.ts";

/** Where a thread works. */
export interface WorkOf {
  /** Its project, with all that it is inside of, from the top. */
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly zoneId: ZoneId;
  /** The thread that it works for, or whose agent has started it. */
  readonly begunFrom?: ThreadId | undefined;
  /** The turn that its agent is at. */
  readonly turn?: string;
}
interface Row extends ByHand {
  readonly turn: string | undefined;
}

const sayings = (all: ReadonlyArray<Row>): ReadonlyArray<Saying> =>
  all.map(({ thing, word }) => ({ by: { kind: "hand", name: "" }, lines: [{ thing, word }] }));

/** `SaidByHand` in memory, for these threads. */
export const saidByHandTest = (threads: ReadonlyMap<ThreadId, WorkOf>) =>
  Layer.sync(SaidByHand, () => {
    let rows: ReadonlyArray<Row> = [];

    /** A thread, and all that it was begun from. */
    const workOf = (id: ThreadId): ReadonlyArray<ThreadId> => {
      const from = threads.get(id)?.begunFrom;
      return [id, ...(from === undefined ? [] : workOf(from))];
    };
    /** The latest first. */
    const lasting = Effect.map(Clock.currentTimeMillis, (now) =>
      rows.filter(({ endsAt }) => endsAt === null || endsAt > now).toReversed(),
    );

    return SaidByHand.of({
      list: Effect.map(lasting, (all) => all.flatMap(({ turn, ...said }) => (turn === undefined ? [said] : []))),
      here: Effect.fnUntraced(function* ({ threadId }, places) {
        const work = workOf(threadId);
        const all = (yield* lasting).filter(({ place }) => place._tag !== "Thread" || work.includes(place.threadId));
        const kept = all.filter(({ turn }) => turn === undefined);
        const at = (isMeant: (place: ByHand["place"]) => boolean) =>
          sayings(kept.filter(({ place }) => isMeant(place)));
        const now = threads.get(threadId)?.turn;
        const [projectIds, zoneIds] = [places.flatMap((place) => place.projectIds), places.map(({ zoneId }) => zoneId)];
        return {
          keptAt: ({ projectIds: line, zoneId }) => [
            at(({ _tag }) => _tag === "Everywhere"),
            at((place) => place._tag === "Zone" && place.zoneId === zoneId && zoneIds.includes(zoneId)),
            ...line.map((id) =>
              at((place) => place._tag === "Project" && place.projectId === id && projectIds.includes(id)),
            ),
            at(({ _tag }) => _tag === "Thread"),
          ],
          forTurn: sayings(all.filter(({ turn }) => turn !== undefined && turn === now)),
        };
      }),
      say: Effect.fnUntraced(function* ({ threadId }, { things, place, lasting: how }, word) {
        const { projectIds = [], zoneId, turn } = threads.get(threadId) ?? {};
        const isForTurn = how._tag === "Turn";
        const root = workOf(threadId).at(-1) ?? threadId;
        // Only what the thread is inside of has a say there, whatever the answer names.
        const at: ByHand["place"] | undefined = isForTurn
          ? turn === undefined
            ? undefined
            : { _tag: "Thread", threadId }
          : place._tag === "Thread"
            ? { _tag: "Thread", threadId: root }
            : place._tag === "Zone"
              ? zoneId === undefined
                ? undefined
                : { _tag: "Zone", zoneId }
              : place._tag === "Project" && !projectIds.includes(place.projectId)
                ? undefined
                : place;
        if (at === undefined) {
          return;
        }
        const saidAt = yield* Clock.currentTimeMillis;
        rows = rows.concat(
          things.map((thing) => ({
            id: ByHandId.make(crypto.randomUUID()),
            thing,
            word,
            place: at,
            endsAt: how._tag === "Until" ? how.endsAt : null,
            saidAt,
            turn: isForTurn ? turn : undefined,
          })),
        );
      }),
      takeBack: (id) =>
        Effect.sync(() => {
          const one = rows.find((row) => row.id === id);
          rows = rows.filter(
            ({ thing, word, place, turn }) =>
              one === undefined ||
              turn !== undefined ||
              !Equal.equals([thing, word, place], [one.thing, one.word, one.place]),
          );
        }),
    });
  });
