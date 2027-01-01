import type { EngineSessionId } from "@loft/domain/Engine";
import type { ProjectId } from "@loft/domain/Project";
import { MESSAGE_KINDS } from "@loft/domain/Thread";
import type { BranchId, ItemContent, ThreadId } from "@loft/domain/Thread";
import type { ContextPart, PartPlace } from "@loft/domain/ThreadContext";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import type { Tools } from "./Contexts.ts";
import { MarkKind } from "./ContextsLive.ts";
import type { ContextQueries, StoredPart } from "./ContextsLive.ts";
import { isInstructionPart } from "./part.ts";
import type { LeftOut, Part } from "./part.ts";

/** Something that a thread shows. */
export interface SaidAt {
  readonly position: number;
  readonly kind: ItemContent["_tag"];
  readonly at: number;
  /** The session whose agent said it. */
  readonly sessionId?: EngineSessionId | undefined;
  /** What a message was sent as. */
  readonly messageId?: string | undefined;
  /** Of a summary. */
  readonly keepsFrom?: number | undefined;
}

/** The conversations that contexts go by, each with a single branch. Whoever has the store writes them. */
export interface AroundContexts {
  readonly threads: Map<
    ThreadId,
    { readonly projectId: ProjectId; readonly branchId: BranchId; readonly said: ReadonlyArray<SaidAt> }
  >;
  /** Whose agent each session is. */
  readonly sessions: Map<EngineSessionId, ThreadId>;
}

interface Row extends Omit<StoredPart, "size"> {
  readonly ordinal: number;
  readonly text: string | null;
  readonly known: Schema.Json | null;
  /** What was known before the text was told, and where that was. */
  readonly was: Pick<Row, "known" | "position"> | null;
}
const asBefore = (row: Row): Row => Object.assign({}, row, row.was, { was: null, text: null });

const PLACES: ReadonlyArray<PartPlace> = ["instructions", "tools", "beginning", "message"];
const isMark = Schema.is(MarkKind);
const bytesOf = (text: string) => new TextEncoder().encode(text);
const sizeOf = ({ text }: Row) => (text === null ? 0 : bytesOf(text).length);
const isSaid = ({ place, text, problem }: Row) => place !== "message" || text !== null || problem !== null;
const inOrder = (one: Row, other: Row) =>
  PLACES.indexOf(one.place) - PLACES.indexOf(other.place) ||
  one.ordinal - other.ordinal ||
  (one.id < other.id ? -1 : 1);

const lastOf = ({ threads }: AroundContexts, id: ThreadId | undefined) =>
  (id && threads.get(id)?.said.at(-1)?.position) ?? 0;
const shownBy = ({ threads }: AroundContexts, branchId: BranchId) =>
  [...threads.values()].find((thread) => thread.branchId === branchId)?.said ?? [];

/** `ContextQueries` in memory. Of a transaction that fails, what it was given stays. */
export const contextStoreTest = (around: AroundContexts): ContextQueries => {
  let rows: ReadonlyArray<Row> = [];
  const forget = (isIt: (row: Row) => boolean) =>
    Effect.sync(() => {
      rows = rows.filter((row) => !isIt(row));
    });

  const add = (sessionId: EngineSessionId, place: PartPlace, parts: ReadonlyArray<Part | LeftOut | Tools>) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      if (!around.sessions.has(sessionId)) {
        return;
      }
      const position = lastOf(around, around.sessions.get(sessionId));
      for (const [ordinal, part] of parts.entries()) {
        const before = rows.find((row) => row.sessionId === sessionId && row.place === place && row.id === part.id);
        const said = "text" in part && part.text !== "" ? part.text : null;
        const problem = "problem" in part ? part.problem : null;
        const isAsBefore = before !== undefined && (said === null || before.text === said);
        const row: Row = {
          sessionId,
          place,
          id: part.id,
          ordinal,
          source: part.source,
          title: part.title,
          // What went with an earlier message is still there when it could not be asked for now, or had nothing to say.
          text: said === null && place === "message" ? (before?.text ?? null) : said,
          isDeferred: "isDeferred" in part && part.isDeferred,
          problem,
          handover: part.handover ?? null,
          known: part.known ?? (problem === null ? null : (before?.known ?? null)),
          was:
            before === undefined || said === null || (before.text !== null && before.position === position)
              ? (before?.was ?? null)
              : before.known === null
                ? null
                : { known: before.known, position: before.position },
          position: said === null && before !== undefined ? before.position : position,
          toldAt: isAsBefore ? before.toldAt : now,
        };
        rows = [...rows.filter((one) => one !== before), row];
      }
    });

  return {
    all: Effect.sync(() =>
      rows
        .filter(isSaid)
        .toSorted(inOrder)
        .map((row) => Struct.omit(Object.assign({}, row, { size: sizeOf(row) }), ["ordinal", "text", "known", "was"])),
    ),
    replace: (sessionId, place, parts) =>
      Effect.andThen(
        forget((row) => row.sessionId === sessionId && row.place === place && !parts.some(({ id }) => id === row.id)),
        add(sessionId, place, parts),
      ),
    add,
    tell: Effect.fnUntraced(function* (sessionId, { told, leftOut, gone }) {
      const isOf = (row: Row) => row.sessionId === sessionId && row.place === "message";
      const isStill = ({ id }: Row) => leftOut.some((one) => one.id === id);
      yield* forget((row) => isOf(row) && gone.includes(row.id));
      yield* add(sessionId, "message", [...told, ...leftOut]);
      yield* forget((row) => isOf(row) && row.text === null && row.known === null && !isStill(row));
      rows = rows.map((row) => (isOf(row) && !isStill(row) ? Object.assign({}, row, { problem: null }) : row));
    }),
    text: (sessionId, place, id) =>
      Effect.sync(() => {
        const row = rows.find((one) => one.sessionId === sessionId && one.place === place && one.id === id);
        return row === undefined || row.text === null ? undefined : bytesOf(row.text);
      }),
    instructions: (sessionId) =>
      Effect.sync(() => {
        const own = rows.filter((one) => one.sessionId === sessionId && one.place === "instructions");
        if (own.length === 0) {
          return undefined;
        }
        return own
          .filter((row) => isInstructionPart(row) && row.text !== null)
          .toSorted(inOrder)
          .map(({ id, source, title, text }) => ({ id, source, title, text: text ?? "" }));
      }),
    toldFrom: (sessionId, position) =>
      Effect.sync(() => {
        const ofThread = [...around.sessions].flatMap(([id, thread]) =>
          thread === around.sessions.get(sessionId) ? [id] : [],
        );
        const line = ofThread.slice(0, ofThread.indexOf(sessionId) + 1);
        const all = rows.filter(({ place }) => place === "message");
        const own = all.filter((row) => row.sessionId === sessionId);
        const lastKnown = new Map(
          line
            .flatMap((id) => all.filter((row) => row.sessionId === id && row.known !== null))
            .map((row) => [row.id, row]),
        );
        const others = [...lastKnown.values()].filter((row) => row.sessionId !== sessionId);
        return [...own, ...others]
          .toSorted(inOrder)
          .flatMap(({ id, source, title, text, known, position: toldTo, sessionId: of_ }) => {
            const isSummedUp = of_ !== sessionId || toldTo < position;
            const bytes = text === null || isSummedUp ? null : bytesOf(text);
            return bytes === null && known === null ? [] : [{ id, source, title, bytes, isSummedUp, known }];
          });
      }),
    knownPart: (sessionId, id, position) =>
      Effect.sync(() => {
        const ofThread = [...around.sessions].flatMap(([one, thread]) =>
          thread === around.sessions.get(sessionId) ? [one] : [],
        );
        const line = ofThread.slice(0, ofThread.indexOf(sessionId) + 1);
        const found = line
          .toReversed()
          .map((one) =>
            rows.find((row) => row.sessionId === one && row.place === "message" && row.id === id && row.known !== null),
          )
          .find((row) => row !== undefined);
        return found === undefined
          ? undefined
          : { known: found.known, isSummedUp: found.sessionId !== sessionId || found.position < position };
      }),
    lastSaid: (id) =>
      Effect.sync(() => around.threads.get(id)?.said.findLast(({ sessionId }) => sessionId !== undefined)?.at),
    forgetFrom: (sessionId, position) =>
      Effect.sync(() => {
        rows = rows.flatMap((row) =>
          row.sessionId !== sessionId ||
          row.place !== "message" ||
          row.position < position ||
          (row.known !== null && row.text === null)
            ? [row]
            : row.was === null
              ? []
              : [asBefore(row)],
        );
      }),
    inherit: ({ to, from, position }) =>
      Effect.sync(() => {
        const has = rows.filter((row) => row.sessionId === to);
        const all = rows.map((row) =>
          row.place === "message" && row.position >= position && row.was !== null ? asBefore(row) : row,
        );
        const gets = all.filter(
          (row) =>
            row.sessionId === from &&
            (row.place === "beginning" ||
              (row.place === "message" && (row.text ?? row.known) !== null && row.position <= position)) &&
            !has.some((one) => one.place === row.place && one.id === row.id),
        );
        rows = [...rows, ...gets.map((row) => Object.assign({}, row, { sessionId: to }))];
      }),
    shown: (sessionId, summedUpTo) =>
      Effect.sync(() =>
        rows
          .filter((row) => row.sessionId === sessionId && isSaid(row))
          .toSorted(inOrder)
          .map((row): ContextPart => {
            const { place, id, source, title, problem, handover, isDeferred, position, toldAt } = row;
            const isSummedUp = (place === "beginning" || place === "message") && position < summedUpTo;
            const state = isDeferred ? "deferred" : isSummedUp ? "summedUp" : "here";
            return { place, id, source, title, size: sizeOf(row), state, problem, handover, toldAt };
          }),
      ),

    revision: (id) =>
      Effect.sync(() => {
        const thread = around.threads.get(id);
        return thread === undefined ? undefined : { branchId: thread.branchId, position: lastOf(around, id) };
      }),
    marks: (branchId, after) =>
      Effect.sync(() =>
        shownBy(around, branchId)
          .flatMap(({ kind, position, keepsFrom = null }) =>
            isMark(kind) && position > after ? [{ kind, position, keepsFrom }] : [],
          )
          .toReversed(),
      ),
    countSpoken: (branchId, before) =>
      Effect.sync(
        () =>
          shownBy(around, branchId).filter(
            ({ kind, position }) => (kind === "User" || kind === "Assistant") && position < before,
          ).length,
      ),
    messageAt: (id, branchId, position) =>
      Effect.sync(() => {
        const thread = around.threads.get(id);
        const said = shownBy(around, branchId);
        const kinds = new Set<string>([...MESSAGE_KINDS, "Handover"]);
        return (
          thread && {
            projectId: thread.projectId,
            before: said.findLast((one) => one.position < position && kinds.has(one.kind))?.position ?? 0,
            id: said.find((one) => one.position === position)?.messageId ?? null,
          }
        );
      }),
  };
};
