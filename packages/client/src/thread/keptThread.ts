import { BranchId, ThreadState, Turn } from "@loft/domain/Thread";
import type { ThreadId, Window } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { kindOf } from "#/connection/kept.ts";
import { EMPTY, endOfView, gapAt, withWindow } from "#/thread/threadView.ts";
import type { ThreadView } from "#/thread/threadView.ts";

// A thread is kept in blocks of positions, and not in turns: a turn may be long, and goes on. What is at a position never
// changes, so with each word only the last block is written anew, whatever is read above it.

/** How many positions a block has. */
const BLOCK = 32;
const blockOf = (position: number) => Math.floor((position - 1) / BLOCK);
/** The last position before it. */
const beginOf = (block: number) => block * BLOCK;

/** What is in a block: turns, or the parts of them that are there. */
const Block = Schema.TaggedStruct("Block", { turns: Schema.Array(Turn) });
const Listed = Schema.Struct({ block: Schema.Int, last: Schema.Int, count: Schema.Int });
type Listed = typeof Listed.Type;
/** The end of the thread, without gaps: all after a position. A block that is not as it is listed here is not used. */
const End = Schema.TaggedStruct("End", {
  branchId: BranchId,
  after: Schema.Int,
  state: ThreadState,
  /** When something had last happened in it by then. */
  at: Schema.optionalKey(Schema.Finite),
  blocks: Schema.Array(Listed),
});
type End = typeof End.Type;
const isEnd = Schema.is(End);
const THREADS = kindOf("threads", Schema.Union([End, Block]));
const END = "end";

/** How many items are read to open a thread: some screens of it. And how many for who scrolls on. */
const FIRST = 100;
const OLDER = 300;

type Turns = ReadonlyArray<Turn>;

/** Turns by the blocks that their items are in. Of one that is in several, each has a part. */
export function blocksOf(turns: Turns): ReadonlyMap<number, Turns> {
  const blocks = new Map<number, Array<Turn>>();
  for (const turn of turns) {
    for (const [block, items] of Map.groupBy(turn.items, ({ position }) => blockOf(position))) {
      const part = items.length === turn.items.length ? turn : { ...turn, items };
      const known = blocks.get(block);
      if (known === undefined) {
        blocks.set(block, [part]);
      } else {
        known.push(part);
      }
    }
  }
  return blocks;
}

const withoutAfter = (turn: Turn, position: number): Turn =>
  (turn.items.at(-1)?.position ?? 0) <= position
    ? turn
    : { ...turn, items: turn.items.filter((item) => item.position <= position) };
const countIn = (turns: Turns) => turns.reduce((sum, { items }) => sum + items.length, 0);
const lastIn = (turns: Turns) => turns.at(-1)?.items.at(-1)?.position ?? 0;
const listed = ([block, turns]: readonly [number, Turns]): Listed => ({
  block,
  last: lastIn(turns),
  count: countIn(turns),
});

/** What a turn says of itself is taken from its last part, so that of the others does not matter. */
const isSamePart = (one: Turn, other: Turn | undefined, isLast: boolean) => {
  if (other === undefined || one.first !== other.first || one.items.length !== other.items.length) {
    return false;
  }
  return (
    one.items.every((item, index) => item === other.items[index]) &&
    (!isLast || Equal.equals({ ...one, items: [] }, { ...other, items: [] }))
  );
};

/** What this device has of a thread, for as long as somebody has it open. */
export interface KeptThread {
  /**
   * The end of it as it was read last, and further up what somebody was reading, if that is asked for; nothing if it is
   * not all here.
   */
  readonly begin: (from?: number) => Effect.Effect<ThreadView | undefined>;
  /** When something had last happened in what `begin` has answered, in milliseconds since the epoch, if that is known. */
  readonly at: () => number | undefined;
  /** What is kept before the position that the view begins after. */
  readonly before: (upTo: number) => Effect.Effect<Window | undefined>;
  /** The view begins anew: nothing that is kept goes before it. */
  readonly letGo: () => void;
  /** Writes what has changed, and when something has last happened in that. */
  readonly write: (view: ThreadView, at?: number) => Effect.Effect<void>;
}

export function keptThread(threadId: ThreadId): KeptThread {
  /** As it is listed on the device. */
  let end: End | undefined;
  /** Whether the view goes on from what is kept, so that what is before the one is before the other. */
  let isBegun = false;
  /** What is written of the blocks that were in the view last. */
  let written: ReadonlyMap<number, Turns> = new Map();
  /** All that may be there, also of what is not listed any more. */
  let there: ReadonlySet<number> = new Set();

  const readEnd = Effect.map(THREADS.parts(threadId, [END]), (parts) => {
    const found = parts.get(END);
    end = isEnd(found) ? found : undefined;
    there = new Set(end?.blocks.map(({ block }) => block));
    return end;
  });

  /** What is kept before a position. Within a block nobody knows, as the view has only the rest of it. */
  const olderThan = (after: number): ReadonlyArray<Listed> =>
    isBegun && end !== undefined && after > end.after && after % BLOCK === 0
      ? end.blocks.filter(({ block }) => beginOf(block) < after)
      : [];

  /** The last of these blocks, up to so many items. It ends before one that is not as it is listed. */
  const read = Effect.fnUntraced(function* (from: End, all: ReadonlyArray<Listed>, most: number) {
    const wanted: Array<Listed> = [];
    for (let count = 0, index = all.length - 1; index >= 0 && count < most; index -= 1) {
      const one = all[index];
      if (one !== undefined) {
        wanted.push(one);
        count += one.count;
      }
    }
    const parts = yield* THREADS.parts(
      threadId,
      wanted.map(({ block }) => String(block)),
    );
    const found = wanted.map((one): readonly [Listed, Turns] => {
      const part = parts.get(String(one.block));
      // More may be there than is listed, where a write broke off.
      const turns = part?._tag === "Block" ? part.turns.map((turn) => withoutAfter(turn, one.last)) : [];
      return [one, turns.filter(({ items }) => items.length > 0)];
    });
    const broken = found.findIndex(([one, turns]) => countIn(turns) !== one.count);
    if (broken !== -1) {
      const [first] = found[broken] ?? [];
      const after = first === undefined ? from.after : beginOf(first.block + 1);
      end = { ...from, after, blocks: from.blocks.filter(({ block }) => beginOf(block) >= after) };
    }
    const whole = broken === -1 ? found : found.slice(0, broken);
    written = new Map([...written, ...whole.map(([{ block }, turns]) => [block, turns] as const)]);
    const first = whole.at(-1)?.[0].block;
    const isAll = first === end?.blocks[0]?.block;
    return first === undefined
      ? undefined
      : {
          after: isAll ? (end?.after ?? 0) : beginOf(first),
          turns: joinedParts(whole.toReversed().flatMap(([, turns]) => turns)),
        };
  });

  const before = Effect.fnUntraced(function* (upTo: number) {
    const older = olderThan(upTo);
    const found = end === undefined || older.length === 0 ? undefined : yield* read(end, older, OLDER);
    return found && { ...found, upTo, goesOn: false, later: [] };
  });

  return {
    begin: Effect.fnUntraced(function* (from?: number) {
      const kept = yield* readEnd;
      if (kept === undefined) {
        return undefined;
      }
      const found = kept.blocks.length === 0 ? { after: kept.after, turns: [] } : yield* read(kept, kept.blocks, FIRST);
      if (found === undefined) {
        return undefined;
      }
      isBegun = true;
      let view: ThreadView = {
        ...EMPTY,
        branchId: kept.branchId,
        gaps: found.after === 0 ? [] : [{ after: 0, upTo: found.after }],
        turns: found.turns,
        state: kept.state,
        isKept: true,
      };
      for (let gap = from && gapAt(view, from); gap; gap = from && gapAt(view, from)) {
        const window = yield* before(gap.upTo);
        if (window === undefined) {
          isBegun = false;
          return undefined;
        }
        view = withWindow(view, gap, window);
      }
      return view;
    }),
    at: () => end?.at,
    before,
    letGo: () => {
      isBegun = false;
    },
    write: (view, at) =>
      Effect.gen(function* () {
        const { branchId, state } = view;
        if (branchId === undefined) {
          return;
        }
        if (end === undefined) {
          yield* readEnd;
        }
        const { after, turns } = endOfView(view);
        const now = blocksOf(turns);
        const older = olderThan(after);
        const ends = new Set(turns.map(({ items }) => items.at(-1)));
        const changed = [...now].filter(([block, parts]) => {
          const known = written.get(block);
          return (
            known?.length !== parts.length ||
            !parts.every((part, index) => isSamePart(part, known[index], ends.has(part.items.at(-1))))
          );
        });
        const left = new Set([...older.map(({ block }) => block), ...now.keys()]);
        const gone = [...there].filter((block) => !left.has(block));
        const next: End = {
          _tag: "End",
          branchId,
          after: older.length === 0 ? after : (end?.after ?? after),
          state,
          ...(at === undefined ? {} : { at }),
          blocks: [...older, ...Array.from(now, listed)],
        };
        const isSame = changed.length + gone.length === 0 && Equal.equals(end, next);
        end = next;
        isBegun = true;
        written = now;
        there = left;
        if (!isSame) {
          yield* THREADS.setParts(
            threadId,
            new Map<string, End | typeof Block.Type | undefined>([
              ...changed.map(([block, parts]) => [String(block), { _tag: "Block", turns: parts }] as const),
              ...gone.map((block) => [String(block), undefined] as const),
              [END, next],
            ]),
          );
        }
      }),
  };
}

/** Parts of the same turn that follow each other, as one. */
function joinedParts(parts: Turns): Turns {
  const all: Array<Turn> = [];
  for (const part of parts) {
    const last = all.at(-1);
    if (last?.first === part.first) {
      all[all.length - 1] = { ...part, items: [...last.items, ...part.items] };
    } else {
      all.push(part);
    }
  }
  return all;
}

/** One that is gone from the server. */
export const dropThread = (threadId: ThreadId): Effect.Effect<void> => THREADS.drop(threadId);
/** Those of which this device has something. */
export const keptThreads: Effect.Effect<ReadonlyArray<string>> = THREADS.keys;

/** Somebody has opened it: what was opened longest ago goes first where there is no more room. */
export const noteOpened = (threadId: ThreadId): Effect.Effect<void> => THREADS.use(threadId);
