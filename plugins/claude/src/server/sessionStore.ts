import type { SessionStore } from "@anthropic-ai/claude-agent-sdk";
import { throughOutages } from "@loft/database/statements";
import { EngineFailed } from "@loft/engine/Engine";
import type { LeaseLost } from "@loft/engine/Engine";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";

import type { SessionRows } from "./SessionRows.ts";

/** Where the SDK keeps a session, and how far the program has come with writing it. */
export const makeSessionStore = Effect.fnUntraced(function* ({
  rows,
  isElsewhere,
  line,
  after,
  guard,
  breakWith,
}: {
  readonly rows: SessionRows;
  /** Whether the program has the record itself. What is written here is then only what Loft goes by. */
  readonly isElsewhere: () => boolean;
  /** The last one that somebody said, as far as it is not among the rows. */
  readonly line: string | undefined;
  /** What was up to this line was said in another session: the program says it once more as it takes that up. */
  readonly after: string | undefined;
  readonly guard: Effect.Effect<void, LeaseLost>;
  readonly breakWith: (error: EngineFailed) => Effect.Effect<void>;
}) {
  const run = Effect.runPromiseWith(yield* Effect.context());
  let lastRow = 0;
  let lastSpoken = line;
  let copiedTo = after;
  /** What the program has said in this turn, and what of it is in the store. */
  const spoken = new Set<string>();
  const stored = new Set<string>();
  const hasAllSaid = () => [...spoken].every((name) => stored.has(name));
  /** Is answered once that is so, for who waits for it. */
  let complete: Deferred.Deferred<void> | undefined;

  // The program's lines are written one batch after another, and an outage is waited out: a batch that the SDK gave up
  // would leave a hole that nobody sees.
  const writing = yield* Semaphore.make(1);
  const ownOf = <Line extends { readonly uuid?: string | undefined }>(entries: ReadonlyArray<Line>) => {
    if (copiedTo === undefined) {
      return entries;
    }
    const at = entries.findLastIndex(({ uuid }) => uuid === copiedTo);
    copiedTo = at === -1 ? copiedTo : undefined;
    return at === -1 ? [] : entries.slice(at + 1);
  };
  const store: SessionStore = {
    load: ({ subpath = "" }) =>
      isElsewhere()
        ? Promise.resolve(null)
        : run(Effect.map(rows.load(subpath), (all) => (all.length === 0 ? null : all.map(({ entry }) => entry)))),
    listSubkeys: () => run(rows.subpaths),
    append: ({ subpath = "" }, all) => {
      const entries = ownOf(all);
      return run(
        throughOutages(rows.append(guard, subpath, entries)).pipe(
          Effect.map((n) => {
            lastRow = Math.max(lastRow, n);
            entries.forEach(({ uuid }) => uuid !== undefined && stored.add(uuid));
            if (complete !== undefined && hasAllSaid()) {
              Deferred.doneUnsafe(complete, Effect.void);
            }
            if (subpath === "") {
              lastSpoken = entries.findLast(({ type }) => type === "assistant" || type === "user")?.uuid ?? lastSpoken;
            }
          }),
          Effect.tapCause((cause) => breakWith(new EngineFailed({ operation: "store", cause }))),
          Semaphore.withPermits(writing, 1),
        ),
      );
    },
  };

  return {
    /** For the SDK. */
    store,
    /** Waits for what is written now. */
    written: Semaphore.withPermits(writing, 1)(Effect.void),
    /** The number of the last line, and the name of the last one that somebody said. */
    last: () => ({ row: lastRow, spoken: lastSpoken }),
    /** The store has this line, though the program that runs now did not write it. */
    reached: (row: number, name: string | undefined): void => {
      lastRow = row;
      lastSpoken = name ?? lastSpoken;
    },
    /** The program has said this, and will write it down. */
    said: (name: string): void => {
      spoken.add(name);
    },
    /** Waits until all that was said in this turn is written. */
    allWritten: Effect.suspend(() => {
      if (hasAllSaid()) {
        return Effect.void;
      }
      complete ??= Deferred.makeUnsafe<void>();
      return Deferred.await(complete);
    }),
    turnEnded: (): void => {
      spoken.clear();
      stored.clear();
    },
  };
});
export type SessionLines = Effect.Success<ReturnType<typeof makeSessionStore>>;
