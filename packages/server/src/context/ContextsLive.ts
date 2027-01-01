import type { EngineSessionId } from "@loft/domain/Engine";
import type { BranchId, ThreadId } from "@loft/domain/Thread";
import { oncePerMoment } from "@loft/database/Moment";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound } from "@loft/domain/error";
import type { ContextPart } from "@loft/domain/ThreadContext";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import type * as SqlError from "effect/sql/SqlError";

import { makeBoard } from "../changes/board.ts";
import { Changes } from "../changes/Changes.ts";
import { Attachments } from "../files/Attachments.ts";
import { pathsOf } from "../files/attachmentPaths.ts";
import { History } from "../history/History.ts";
import type { PluginNews } from "../history/History.ts";
import { textOf } from "../history/parts.ts";
import { boundaryOf } from "../history/render/message.ts";
import { SessionStore } from "../history/SessionStore.ts";
import type { Session } from "../history/SessionStore.ts";
import { SessionStoreLive } from "../history/SessionStoreLive.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { Contexts } from "./Contexts.ts";
import { ContextStore } from "./ContextStore.ts";
import { ContextStoreLive } from "./ContextStoreLive.ts";
import { LOFT, RECORDED } from "./part.ts";
import { isFromEngine, piecesOf, readPiece, sharesOf, wholeSize } from "./pieces.ts";

const SUMMARY = "summary";

/** What a session knows of the conversation as it was, and not because it was told or in a summary. */
interface Knowing {
  /** Nothing if nobody has run the thread's agent there yet. */
  readonly sessionId: EngineSessionId | undefined;
  readonly began: number;
  /** Of what it was only told, the first and the last positions. */
  readonly missed: ReadonlyArray<readonly [number, number]>;
  /** The position of its last summary; 0 without one. */
  readonly summary: number;
  /** The first that it has beside that; without a summary, the first after it began. */
  readonly first: number;
  /** The last message before that: what plugins put there since came with the next one. */
  readonly message: number;
}
const isMissed = ({ missed }: Pick<Knowing, "missed">, position: number) =>
  missed.some(([first, last]) => position >= first && position <= last);

export const makeContexts = Effect.fn("makeContexts")(function* () {
  const store = yield* ContextStore;
  const sessions = yield* SessionStore;
  const atomically = yield* makeAtomically;
  const history = yield* History;
  const { threads: changed } = yield* Changes;
  const written = makeBoard<ReadonlySet<ThreadId> | "all">();
  yield* changed.pipe(Stream.runForEach(written.tell), Effect.forkScoped);
  const { readingOf } = (yield* PluginRegistry).kinds;
  const attachments = yield* Attachments;

  /** Of a session, by what its branch shows. */
  const knowingOf = Effect.fnUntraced(function* (branchId: BranchId, session: Session | undefined) {
    const { id: sessionId, began = 0, missed = [] } = session ?? {};
    const known = { sessionId, began, missed };
    const shown = yield* ask(store.marks(branchId, began));
    const summary = shown.find(({ kind, position }) => kind === "Compaction" && !isMissed(known, position));
    const first = summary === undefined ? known.began + 1 : (summary.keepsFrom ?? summary.position);
    const message = shown.find(({ kind, position }) => kind !== "Compaction" && position < first);
    return {
      ...known,
      summary: summary?.position ?? 0,
      first,
      message: message?.position ?? known.began,
    } satisfies Knowing;
  });
  /** Of the session that the last message of a branch went to. */
  const lastKnowing = (branchId: BranchId) =>
    Effect.flatMap(ask(sessions.last(branchId)), (session) => knowingOf(branchId, session));

  /** What a branch shows after a position, without the long texts that an engine told. */
  const readAfter = Effect.fnUntraced(function* (branchId: BranchId, position: number) {
    const heads = yield* history.headsAfter(branchId, position);
    const cut = heads.filter(({ content, parts }) => parts.length > 0 && !isFromEngine(content));
    const whole = new Map(
      (yield* history.itemsAt(
        branchId,
        cut.map((item) => item.position),
      )).map((item) => [item.position, { ...item, parts: [] }]),
    );
    return heads.map((head) => whole.get(head.position) ?? head);
  });

  /** Whether something in a thread may be another than before, at first and whenever it is written. */
  const stepsOf = Effect.fnUntraced(function* (id: ThreadId) {
    // Before the first read, so nothing written in between is missed.
    const { take } = yield* written.read<true>((piece, threads) =>
      piece === true || threads === "all" || threads.has(id) ? true : undefined,
    );
    return Stream.concat(Stream.succeed(true), Stream.fromEffectRepeat(take));
  });

  const lastOf = Effect.fnUntraced(function* (id: ThreadId) {
    return (yield* ask(store.lastPosition(id))) ?? (yield* new NotFound({ entity: "Thread", id }));
  });

  /** As several are told by it before a message. */
  const lastSaid = oncePerMoment((id: ThreadId) => Effect.map(ask(store.lastSaid(id)), (at) => ({ at })));

  const write = (change: Effect.Effect<void, SqlError.SqlError>) => orDieAway(atomically(change));

  return Contexts.of({
    instructed: (sessionId, parts) => write(store.replace(sessionId, "instructions", parts)),
    equipped: (sessionId, tools) => write(store.replace(sessionId, "tools", tools)),
    began: (sessionId, part) => write(store.add(sessionId, "beginning", [part])),
    beginning: Effect.fn("Contexts.beginning")(function* (sessionId, id = RECORDED) {
      const bytes = yield* ask(store.text(sessionId, "beginning", id));
      return bytes === undefined ? undefined : textOf(bytes);
    }),
    told: (sessionId, news) => write(store.tell(sessionId, news)),
    known: Effect.fn("Contexts.known")(function* (sessionId) {
      const session = yield* ask(sessions.get(sessionId));
      const knowing =
        session === undefined || session.branchId === null ? undefined : yield* knowingOf(session.branchId, session);
      const isSummedUp = knowing !== undefined && knowing.summary > 0;
      const known = yield* ask(store.toldFrom(sessionId, isSummedUp ? knowing.first : 0));
      return {
        parts: known.flatMap(({ id, source, title, bytes }) =>
          bytes === null ? [] : [{ id, source, title, text: textOf(bytes) }],
        ),
        changes: new Map(
          known.flatMap(({ id, isSummedUp: isForgotten, known: knownWith }) =>
            knownWith === null ? [] : [[id, { known: knownWith, isForgotten }] as const],
          ),
        ),
      };
    }),
    lastSaid: (id) => Effect.map(lastSaid(id), ({ at }) => at),
    lost: (sessionId, position) => ask(store.forgetFrom(sessionId, position)),
    inherited: (inherited) => write(Effect.andThen(sessions.inherit(inherited), store.inherit(inherited))),
    thread: Effect.fn("Contexts.thread")(function* (id) {
      yield* lastOf(id);
      const branchId = yield* history.branch(id);
      const knowing = yield* lastKnowing(branchId);
      const { sessionId, summary: summedAt, first, message } = knowing;
      const summedUpTo = summedAt === 0 ? 0 : first;
      const parts = sessionId === undefined ? [] : yield* ask(store.shown(sessionId, summedUpTo));
      const items = (yield* readAfter(branchId, message)).filter(({ position }) => !isMissed(knowing, position));
      const { pieces } = piecesOf(items, { untold: [], first, readingOf });
      const summed = items.find(({ position }) => position === summedAt);
      const summary: ReadonlyArray<ContextPart> =
        summed?.content._tag === "Compaction"
          ? [
              {
                place: "summary",
                id: SUMMARY,
                source: LOFT,
                title: "Summary",
                size: wholeSize(summed, "/summary", summed.content.summary),
                state: "here",
                problem: null,
                handover: null,
                toldAt: summed.createdAt,
              },
            ]
          : [];
      return {
        parts: [...parts, ...summary],
        conversation: sharesOf(pieces),
        summedUp: yield* ask(store.countSpoken(branchId, summedUpTo)),
      };
    }),
    follow: (id) =>
      Stream.unwrap(
        Effect.map(stepsOf(id), (steps) =>
          steps.pipe(
            Stream.mapEffect(() => lastOf(id)),
            Stream.changes,
          ),
        ),
      ),
    pieces: (id, { withSummedUp }) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const steps = yield* stepsOf(id);
          let known:
            | {
                /** What it is of: the branch, the session, and what that knows. */
                readonly of: string;
                readonly last: number;
                readonly untold: ReadonlyArray<PluginNews>;
              }
            | undefined;
          const more = Effect.gen(function* () {
            yield* lastOf(id);
            const branchId = yield* history.branch(id);
            const knowing = yield* lastKnowing(branchId);
            const { sessionId, began, missed, summary, first, message } = knowing;
            const of = [branchId, sessionId, began, missed.length, summary].join(" ");
            const before = known?.of === of ? known : undefined;
            const start = withSummedUp && summary > 0 ? 0 : message;
            const items = yield* readAfter(branchId, before?.last ?? start);
            const { pieces, untold } = piecesOf(
              // What it was only told since is in a part of its own.
              items.filter(({ position }) => position < first || !isMissed(knowing, position)),
              { untold: before?.untold ?? [], first, readingOf },
            );
            known = { of, last: items.at(-1)?.position ?? before?.last ?? start, untold };
            return {
              isAnew: before === undefined,
              pieces: withSummedUp ? pieces : pieces.filter(({ isHere }) => isHere),
            };
          });
          return steps.pipe(
            Stream.mapEffect(() => more),
            Stream.filter(({ isAnew, pieces }) => isAnew || pieces.length > 0),
          );
        }),
      ),
    piece: Effect.fn("Contexts.piece")(function* ({ threadId, position, kind, index }) {
      yield* lastOf(threadId);
      const branchId = yield* history.branch(threadId);
      const [item] = yield* history.itemsAt(branchId, [position]);
      const message = yield* ask(store.messageAt(threadId, branchId, position));
      const news = (yield* history.putAfter(threadId, message?.before ?? position)).filter(
        (put) => put.position < position,
      );
      const files = message === undefined ? [] : yield* attachments.list(message.projectId);
      const read =
        item === undefined
          ? undefined
          : readPiece(item.content, { kind, index }, news, {
              boundary: boundaryOf(message?.id ?? ""),
              paths: pathsOf(files),
              readingOf,
            });
      return read ?? (yield* new NotFound({ entity: "Part", id: `${position}/${kind}/${index}` }));
    }),
    text: Effect.fn("Contexts.text")(function* ({ threadId, place, id }) {
      yield* lastOf(threadId);
      const { sessionId, summary } = yield* lastKnowing(yield* history.branch(threadId));
      if (place === "summary") {
        const found = summary === 0 ? undefined : yield* history.itemAt(threadId, summary);
        return found?.item.content._tag === "Compaction"
          ? found.item.content.summary
          : yield* new NotFound({ entity: "Part", id });
      }
      const bytes = sessionId === undefined ? undefined : yield* ask(store.text(sessionId, place, id));
      return bytes === undefined ? yield* new NotFound({ entity: "Part", id }) : textOf(bytes);
    }),
  });
});

export const ContextsLive = Layer.effect(Contexts, makeContexts()).pipe(
  Layer.provide(Layer.merge(ContextStoreLive, SessionStoreLive)),
);
