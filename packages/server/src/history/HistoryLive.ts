import type { BranchId } from "@loft/domain/Thread";
import { partOf } from "@loft/database/statements";
import { ask, makeAtomically, orDieAway } from "@loft/database/Store";
import { NotFound } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BranchStore } from "./BranchStore.ts";
import { BranchStoreLive } from "./BranchStoreLive.ts";
import { History } from "./History.ts";
import { ItemStore } from "./ItemStore.ts";
import { ItemStoreLive } from "./ItemStoreLive.ts";
import { ABOVE, beginOf, BELOW, endOf, isWithin, OLDER } from "./paging.ts";
import type { PageSize } from "./paging.ts";
import { textOf } from "./parts.ts";
import { makeRecording } from "./recording.ts";
import { SessionStoreLive } from "./SessionStoreLive.ts";
import { TellingStore } from "./TellingStore.ts";
import { TellingStoreLive } from "./TellingStoreLive.ts";
import { ThreadInboxLive } from "./ThreadInboxLive.ts";
import { ThreadStore } from "./ThreadStore.ts";
import { ThreadStoreLive } from "./ThreadStoreLive.ts";
import { TurnStore } from "./TurnStore.ts";
import { TurnStoreLive } from "./TurnStoreLive.ts";
import { versionsOf } from "./versions.ts";

/** What was before the first turn, such as an environment that was attached before anybody wrote. */
const beforeAll = (items: ReadonlyArray<Thread.ItemHead>, first: Thread.ItemHead): Thread.Turn => ({
  ordinal: 0,
  first: 0,
  state: "done",
  startedAt: first.createdAt,
  endedAt: first.createdAt,
  usage: {},
  isShared: false,
  context: null,
  items,
});

export const makeHistory = Effect.fn("makeHistory")(function* () {
  const threads = yield* ThreadStore;
  const branches = yield* BranchStore;
  const items = yield* ItemStore;
  const turns = yield* TurnStore;
  const tellings = yield* TellingStore;
  const record = yield* makeRecording();
  const atomically = yield* makeAtomically;

  const current = Effect.fnUntraced(function* (id: Thread.ThreadId) {
    return (yield* branches.current(id)) ?? (yield* Effect.die(new Error("The thread has no branch")));
  });
  /** Also keeps others from writing in the thread until the transaction ends. */
  const takePositions = Effect.fnUntraced(function* (id: Thread.ThreadId, count: number) {
    return (yield* threads.takePositions(id, count)) ?? (yield* Effect.die(new Error("The thread is gone")));
  });

  /** Where a page begins that ends before a position. */
  const beginBefore = Effect.fnUntraced(function* (branchId: BranchId, before: number, size: PageSize) {
    const behind = {
      items: yield* items.behind(branchId, before, size.items + 1),
      turns: yield* turns.behind(branchId, before, size.turns + 1),
    };
    return beginOf(behind, size);
  });

  const aheadOf = Effect.fnUntraced(function* (branchId: BranchId, after: number, size: PageSize) {
    return {
      items: yield* items.ahead(branchId, after, size.items + 1),
      turns: yield* turns.ahead(branchId, after, size.turns + 1),
    };
  });
  /** Where a page ends that begins after a position; nothing if it reaches the end. */
  const endAfter = (branchId: BranchId, after: number, size: PageSize) =>
    Effect.map(aheadOf(branchId, after, size), (ahead) => endOf(ahead, size));

  /** The end of what is before a position: a turn goes on behind it unless one begins there. */
  const endBefore = Effect.fnUntraced(function* (branchId: BranchId, before: number) {
    const [last] = yield* items.behind(branchId, before, 1);
    const upTo = last?.position ?? 0;
    const [next] = yield* items.ahead(branchId, upTo, 1);
    const [turn] = yield* turns.ahead(branchId, upTo, 1);
    return next === undefined ? undefined : { upTo, goesOn: turn !== next.position };
  });

  /** What is between two positions, and the turn that the first of them is in. */
  const turnsBetween = Effect.fnUntraced(function* (branchId: BranchId, after: number, before: number) {
    const known = yield* items.heads(branchId, after, before);
    const found = yield* turns.shown(branchId, after, before);
    const [first] = found;
    // What was written between the two reads is in what is said of the turns: one that has just ended would be over
    // without its last words, and the items of one that has just begun would count to the one before it.
    const last = known.at(-1)?.position ?? after;
    const upTo = first?.upTo ?? last;
    const heads = upTo > last ? [...known, ...(yield* items.heads(branchId, last, upTo + 1))] : known;
    const early = heads.filter(({ position }) => first === undefined || position < first.first);
    const [earliest] = early;
    return [
      ...(earliest === undefined ? [] : [beforeAll(early, earliest)]),
      ...found.map(({ askedBy, levels, heldBy, places, patch, upTo: _upTo, ...turn }, index): Thread.Turn => {
        const to = found[index + 1]?.first ?? Infinity;
        return Object.assign(
          {},
          turn,
          patch ?? {},
          askedBy === null ? {} : { askedBy },
          levels === null ? {} : { levels },
          heldBy === null ? {} : { heldBy },
          places === null ? {} : { places },
          {
            items: heads.filter(({ position }) => position >= turn.first && position < to),
          },
        );
      }),
    ];
  });

  return History.of({
    branch: (id) => ask(current(id)),
    choose: Effect.fn("History.choose")(function* (id, branchId) {
      const isShown = yield* Effect.andThen(threads.takePositions(id, 0), branches.show(id, branchId)).pipe(
        atomically,
        orDieAway,
      );
      return isShown ? undefined : yield* new NotFound({ entity: "Message", id: branchId });
    }),
    beginningOf: (id, position) => Effect.map(ask(branches.beginningOf(id, position)), (at) => at ?? 0),
    versions: Effect.fn("History.versions")(function* (id) {
      return versionsOf(yield* ask(branches.ofThread(id)), yield* ask(branches.steps(id)));
    }),
    callAt: (id, callId) => ask(items.callAt(id, callId)),
    calledAt: (id, callId) => ask(items.calledAt(id, callId)),
    spokenAt: (id, position) => ask(items.spokenAt(id, position)),
    outline: (id, before, most) => ask(items.outline(id, before, most)),
    files: (id) => ask(items.files(id)),
    exchanges: Effect.fn("History.exchanges")(function* (id, wanted) {
      const found = yield* items.exchanges(id, wanted);
      const at = [...new Set(found.flatMap(({ position, after }) => [position, ...after]))];
      const whole = new Map(
        (at.length === 0 ? [] : yield* items.read({ threadId: id }, { at })).map((item) => [item.position, item]),
      );
      const itemsAt = (positions: ReadonlyArray<number>) => positions.flatMap((position) => whole.get(position) ?? []);
      return found.flatMap(({ position, after, sentAt, key, isAfterOthers }) =>
        itemsAt([position]).map((said) => ({ said, after: itemsAt(after), sentAt, key, isAfterOthers })),
      );
    }, ask),
    begin: Effect.fn("History.begin")(function* (id, from) {
      yield* branches.add(id, from);
      if (from !== undefined) {
        // What it shows of the other one has these.
        yield* takePositions(id, from.at);
      }
    }, ask),
    turnOff: Effect.fn("History.turnOff")(
      function* (id, position) {
        yield* takePositions(id, 0);
        const left = yield* branches.leave(id);
        if (left === undefined) {
          return yield* Effect.die(new Error("The thread has no branch"));
        }
        return yield* branches.add(id, { branchId: left, at: position });
      },
      atomically,
      orDieAway,
    ),
    emptyAfter: Effect.fn("History.emptyAfter")(function* (id, at) {
      const empty = (yield* branches.ofThread(id)).filter(({ after, isEmpty }) => isEmpty && after === at);
      return empty.toSorted((one, other) => one.rank - other.rank)[0]?.id;
    }, ask),
    turnTrees: (id) => ask(turns.started(id)),
    lastTurn: Effect.fn("History.lastTurn")(function* (id) {
      const last = yield* turns.lastOf(id);
      // It goes on in the branch that this one left.
      return last?.state === "running" && !last.isOwn ? "stopped" : last?.state;
    }, ask),
    heardInLastTurn: Effect.fn("History.heardInLastTurn")(function* (id) {
      const first = yield* turns.workOf(id);
      return first === undefined
        ? []
        : yield* items.read({ threadId: id }, { after: first - 1, kinds: ["User", "Wake"] });
    }, ask),
    endsForPerson: Effect.fn("History.endsForPerson")((id) => turns.endForPerson(id), ask),
    isForPerson: Effect.fn("History.isForPerson")((id) => turns.isForPerson(id), ask),
    openTurn: Effect.fn("History.openTurn")(function* (id) {
      const branchId = yield* current(id);
      const last = yield* turns.last(branchId);
      if (last === undefined || last.branchId !== branchId || last.state !== "running") {
        return undefined;
      }
      const told = yield* tellings.toldIn(id, last);
      const names = new Map(told.map((one) => [one.position, one]));
      const whole = (yield* items.at(told)).map(({ position, content }) => ({
        content,
        nativeId: names.get(position)?.nativeId ?? null,
        messageId: names.get(position)?.messageId ?? null,
      }));
      return { key: `${branchId}:${last.ordinal}`, items: whole };
    }, ask),
    // Pi has much to store that is nothing to the history. In its transaction this has a savepoint, as it starts again by
    // itself there.
    record: Effect.fn("History.record")((id, events) =>
      events.length === 0 ? Effect.void : record(id, events).pipe(partOf(atomically), ask),
    ),
    giveUp: (id) => ask(Effect.flatMap(current(id), turns.giveUp)),
    note: Effect.fn("History.note")(
      function* (id, note) {
        const position = yield* takePositions(id, 1);
        yield* items.add([{ branchId: yield* current(id), position, content: note }]);
      },
      atomically,
      orDieAway,
    ),
    itemsAfter: (id, position) => ask(items.read({ threadId: id }, { after: position })),
    itemsOf: (branchId, position) => ask(items.read({ branchId }, { after: position })),
    itemsAt: (branchId, positions) =>
      positions.length === 0 ? Effect.succeed([]) : ask(items.read({ branchId }, { at: positions })),
    headsAfter: (branchId, position) => ask(items.heads(branchId, position, Number.MAX_SAFE_INTEGER)),
    headsAt: (branchId, positions) => ask(items.headsAt(branchId, positions)),
    putAfter: (id, position) =>
      Effect.map(ask(items.read({ threadId: id }, { after: position, kinds: ["Plugin"] })), (found) =>
        found.flatMap(({ content, ...item }) => (content._tag === "Plugin" ? [{ ...item, content }] : [])),
      ),
    itemsBefore: (id, position, { kinds, most }) =>
      ask(items.read({ threadId: id }, { before: position, kinds, most: { count: most, from: "end" } })),
    itemAt: Effect.fn("History.itemAt")(function* (id, position) {
      const found = yield* branches.showing(id, position);
      const [item] = yield* items.at(found === undefined ? [] : [{ branchId: found.saidOn, position }]);
      return found === undefined || item === undefined
        ? undefined
        : {
            item: { position, createdAt: item.createdAt, content: item.content },
            branchId: found.branchId,
            isCurrent: found.isCurrent,
          };
    }, ask),
    itemsAround: Effect.fn("History.itemsAround")(function* (id, position, reach, options) {
      const shown = options?.anyVersion === true ? yield* branches.showing(id, position) : undefined;
      const branchId = shown?.branchId ?? (yield* current(id));
      return [
        ...(yield* items.read({ branchId }, { before: position, most: { count: reach, from: "end" } })),
        ...(yield* items.read({ branchId }, { after: position - 1, most: { count: reach + 1, from: "start" } })),
      ];
    }, ask),
    at: (places) => ask(items.at(places)),
    turns: Effect.fn("History.turns")(function* (branchId, { before = Number.MAX_SAFE_INTEGER, from, size }) {
      const last = yield* beginBefore(branchId, before, size);
      const after =
        from === undefined || from > last ? last : Math.min(last, yield* beginBefore(branchId, from + 1, ABOVE));
      const found = yield* turnsBetween(branchId, after, before);
      return { after, turns: found.filter((turn) => turn.items.length > 0) };
    }, ask),
    window: Effect.fn("History.window")(function* (branchId, where) {
      const after =
        "after" in where
          ? where.after
          : "before" in where
            ? yield* beginBefore(branchId, where.before, OLDER)
            : yield* beginBefore(branchId, where.around + 1, ABOVE);
      const end =
        "before" in where
          ? yield* endBefore(branchId, where.before)
          : "after" in where
            ? yield* endAfter(branchId, after, OLDER)
            : yield* endAfter(branchId, where.around, BELOW);
      const found = yield* turnsBetween(branchId, after, end === undefined ? Number.MAX_SAFE_INTEGER : end.upTo + 1);
      const calls = found.flatMap((turn) =>
        turn.items.flatMap(({ content }) =>
          content._tag === "Assistant" ? content.toolCalls.map(({ callId }) => callId) : [],
        ),
      );
      return {
        after,
        upTo: end?.upTo ?? null,
        goesOn: end?.goesOn ?? false,
        turns: found.filter((turn) => turn.items.length > 0),
        later: end === undefined ? [] : yield* items.cameOf(branchId, calls, end.upTo),
      };
    }, ask),
    turnsSince: Effect.fn("History.turnsSince")(function* (branchId, after) {
      return { after, turns: yield* turnsBetween(branchId, after, Number.MAX_SAFE_INTEGER) };
    }, ask),
    isWithin: Effect.fn("History.isWithin")(function* (branchId, after, size) {
      return isWithin(yield* aheadOf(branchId, after, size), size);
    }, ask),
    parting: Effect.fn("History.parting")(function* (id, one, other) {
      const steps = yield* ask(branches.steps(id));
      const uppers = (branchId: BranchId) =>
        steps
          .filter(({ from }) => from === branchId)
          .map(({ through, upper }) => [through, upper ?? Number.MAX_SAFE_INTEGER] as const);
      const known = new Map(uppers(one));
      return Math.max(0, ...uppers(other).map(([through, upper]) => Math.min(upper, known.get(through) ?? 0)));
    }),
    content: Effect.fn("History.content")(function* (id, { position, path }) {
      const part = yield* ask(items.part(id, position, path));
      return part === undefined
        ? yield* new NotFound({ entity: "Content", id: `${position}${path}` })
        : { mediaType: part.mediaType, text: textOf(part.bytes) };
    }),
    collect: orDieAway(atomically(branches.collect)),
  });
});

export const HistoryLive = Layer.effect(History, makeHistory()).pipe(
  Layer.provide(
    Layer.mergeAll(
      ThreadStoreLive,
      ThreadInboxLive,
      BranchStoreLive,
      ItemStoreLive,
      TurnStoreLive,
      SessionStoreLive,
      TellingStoreLive,
    ),
  ),
);
