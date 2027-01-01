import { InTransaction } from "@loft/database/statements";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { EngineId, EngineSessionId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { threadOf } from "@loft/domain/testing/threads";
import { BranchId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import { LeaseLost } from "@loft/engine/Engine";
import type { Beginning } from "@loft/plugin/server/Handover";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Contexts } from "../src/context/Contexts.ts";
import { Engines } from "../src/engines/Engines.ts";
import { Handovers } from "../src/engines/Handovers.ts";
import type { Need } from "../src/engines/Handovers.ts";
import { makeSessionPlanning } from "../src/engines/sessionPlanning.ts";
import { History } from "../src/history/History.ts";
import { SessionStore } from "../src/history/SessionStore.ts";
import type { AddSession, LastSaid } from "../src/history/SessionStore.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Harnesses } from "../src/providers/Harnesses.ts";
import { engineNamed } from "./support/kits/modelsHere.ts";

const [ROWING, SAILING] = [EngineId.make("rowing"), EngineId.make("sailing")];
const [OLD, PLANNED, NEW] = [1, 2, 3].map((n) => EngineSessionId.make(`00000000-0000-4000-8000-00000000000${n}`)) as [
  EngineSessionId,
  EngineSessionId,
  EngineSessionId,
];
const BRANCH = BranchId.make("00000000-0000-4000-8000-000000000009");
const OTHER_BRANCH = BranchId.make("00000000-0000-4000-8000-000000000007");
const MODEL = ModelId.make("pier/opus");
const THREAD = threadOf("00000000-0000-4000-8000-000000000008", { model: MODEL, engine: ROWING });

/** The last word in the thread is that of a session of this engine, which another one can take up there. */
const said = (more: Partial<LastSaid> = {}): LastSaid => ({
  position: 7,
  sessionId: OLD,
  engine: ROWING,
  harness: null,
  native: "n-old",
  isLost: false,
  at: "p7",
  model: MODEL,
  effort: null,
  profile: null,
  ...more,
});

interface State {
  readonly goingOn?: { readonly id: EngineSessionId; readonly native: string | null };
  readonly last?: LastSaid;
  /** What was made for the session that was planned. */
  readonly seed?: string;
  readonly harness?: string;
  readonly beginning?: Beginning;
  /** A person chooses another version of the thread while something is made. */
  readonly isEditedMeanwhile?: true;
  readonly losesLease?: "before" | "during";
}

/** Which session goes on, and what is written down for that. */
const planned = Effect.fnUntraced(function* (state: State, thread: Thread.Thread = THREAD) {
  let now = state;
  let branch = BRANCH;
  const added: Array<AddSession> = [];
  const notes: Array<Thread.ItemContent> = [];
  let cleared = false;
  const began = new Map<EngineSessionId, string>();
  const inherited: Array<unknown> = [];
  const needs: Array<Need> = [];
  const returned: Array<unknown> = [];
  const engines = [engineNamed("rowing", [], { name: "Rowing" }), engineNamed("sailing", [], { name: "Sailing" })];
  const around = Layer.mergeAll(
    WithoutDatabase,
    Layer.mock(SessionStore, {
      goingOn: () => Effect.sync(() => now.goingOn),
      lastSaid: () => Effect.sync(() => now.last),
      isFirst: () => Effect.sync(() => now.last === undefined),
      add: (session) =>
        Effect.sync(() => {
          added.push(session);
          return NEW;
        }),
      returnTo: (id, missed) =>
        Effect.sync(() => {
          returned.push([id, missed]);
          return "n-old";
        }),
    }),
    Layer.mock(ThreadStore, {
      takePositions: () => Effect.succeed(0),
      setHandover: () =>
        Effect.sync(() => {
          cleared = true;
        }),
    }),
    Layer.mock(Engines, {
      find: (id) =>
        Effect.sync(() => {
          const engine = engines.find((one) => one.id === id);
          return engine && { engine, readOptions: Effect.succeed, gone: Effect.never };
        }),
      models: Effect.succeed([]),
      awaited: () => Effect.void,
    }),
    Layer.mock(Projects, {}),
    Layer.mock(History, {
      branch: () => Effect.sync(() => branch),
      note: (_id, item) => Effect.sync(() => void notes.push(item)),
    }),
    Layer.mock(Contexts, {
      beginning: () => Effect.sync(() => now.seed),
      began: (id, { text }) => Effect.sync(() => void began.set(id, text)),
      inherited: (one) => Effect.sync(() => void inherited.push(one)),
    }),
    Layer.mock(Harnesses, { behind: () => Effect.sync(() => now.harness ?? null) }),
    Layer.mock(Handovers, {
      make: (_thread, need) =>
        Effect.gen(function* () {
          expect(yield* InTransaction).toBe(false);
          needs.push(need);

          if (state.isEditedMeanwhile === true && needs.length === 1) {
            branch = OTHER_BRANCH;
            now = {};
            return undefined;
          }
          return state.beginning === undefined
            ? undefined
            : {
                beginning: state.beginning,
                way: { id: "record", name: "Record" } as never,
                instead: undefined,
                why: undefined,
                used: {},
                upTo: 7,
              };
        }),
    }),
  );
  const { need, plan } = yield* Effect.provide(makeSessionPlanning(), around);
  const guard = Effect.gen(function* () {
    expect(yield* InTransaction).toBe(true);
    if (state.losesLease === "before" || (state.losesLease === "during" && needs.length > 0)) {
      return yield* new LeaseLost({ threadId: thread.id });
    }
  });
  const { sessionId, from, forkedFrom, isFirst } = yield* plan(thread, () => Effect.void, guard).pipe(
    Effect.tapErrorTag("LeaseLost", () =>
      Effect.sync(() => {
        expect([added, notes, [...began], inherited, returned, cleared]).toEqual([[], [], [], [], [], false]);
      }),
    ),
  );
  return {
    sessionId,
    from,
    forkedFrom,
    isFirst,
    added,
    notes,
    began: [...began],
    inherited,
    needs,
    returned,
    need: yield* need(thread),
  };
});

it.effect("refuses to create a session after losing the lease", () =>
  Effect.gen(function* () {
    expect(yield* Effect.flip(planned({ losesLease: "before" }))).toMatchObject({ _tag: "LeaseLost" });
  }),
);

it.effect("discards a handover made while another server took the thread", () =>
  Effect.gen(function* () {
    const stale = planned({
      last: said({ engine: SAILING }),
      beginning: { _tag: "Text", text: "From the old session" },
      losesLease: "during",
    });
    expect(yield* Effect.flip(stale)).toMatchObject({ _tag: "LeaseLost" });
  }),
);

it.effect("begins a thread with a session that knows nothing, and goes on with that", () =>
  Effect.gen(function* () {
    const first = yield* planned({});
    expect(first).toMatchObject({ sessionId: NEW, from: { _tag: "New", seed: undefined }, isFirst: true });
    expect(first.added).toEqual([
      { threadId: THREAD.id, branchId: BRANCH, engine: ROWING, harness: null, told: 0, began: 0 },
    ]);
    const next = yield* planned({ goingOn: { id: OLD, native: "n-old" }, last: said() });
    expect(next).toMatchObject({ sessionId: OLD, from: { _tag: "Resume", native: "n-old" }, isFirst: false });
    expect([next.added, next.notes, next.need]).toEqual([[], [], undefined]);
  }),
);

it.effect("takes up another session where that was, and says that it knows nothing that came after", () =>
  Effect.gen(function* () {
    const { added, from, forkedFrom, inherited, need, notes, sessionId } = yield* planned({ last: said() });
    expect([sessionId, from, forkedFrom]).toEqual([NEW, { _tag: "Fork", native: "n-old", at: "p7" }, OLD]);
    expect(added).toMatchObject([{ told: 7, began: 7 }]);
    expect(inherited).toEqual([{ to: NEW, from: OLD, position: 7 }]);
    expect([notes, need]).toEqual([[], undefined]);
    // The server stopped before the engine had it.
    const again = yield* planned({ last: said(), goingOn: { id: PLANNED, native: null } });
    expect([again.sessionId, again.from._tag, again.forkedFrom, again.added]).toEqual([PLANNED, "Fork", OLD, []]);
  }),
);

it.effect.each<readonly [string, Partial<LastSaid>, string | undefined, Thread.HandoverItem["because"]]>([
  ["another engine had the word", { engine: SAILING }, undefined, "engine"],
  ["another account had it", { harness: "mine" }, "yours", "engine"],
  ["the engine has lost it", { isLost: true }, undefined, "lost"],
  ["the engine names no place in it", { at: null }, undefined, "fork"],
  ["its session is forgotten", { engine: null, native: null, isLost: null, sessionId: null }, undefined, "fork"],
])("hands all of it over where %s", ([, more, harness, because]) =>
  Effect.gen(function* () {
    const { added, began, from, need, needs, notes, sessionId } = yield* planned({
      last: said(more),
      ...(harness === undefined ? {} : { harness }),
      beginning: { _tag: "Record", text: "All that was said" } as never,
    });
    expect([sessionId, from]).toEqual([NEW, { _tag: "New", seed: "All that was said" }]);
    expect(notes).toEqual([{ _tag: "Handover", engine: "Rowing", because, how: "Record", way: "record" }]);
    expect(added).toMatchObject([{ told: 7, began: 7, harness: harness ?? null }]);
    expect(began).toEqual([[NEW, "All that was said"]]);
    // A person is told of the same before they write.
    expect(needs[0]).toMatchObject({ because });
    expect(need).toMatchObject({ because, engine: { id: ROWING, name: "Rowing" } });
  }),
);

it.effect("does not make again what was made for a session that the engine never had", () =>
  Effect.gen(function* () {
    const { from, needs, notes, sessionId } = yield* planned({
      last: said({ engine: SAILING }),
      goingOn: { id: PLANNED, native: null },
      seed: "Made before",
    });
    expect([sessionId, from]).toEqual([PLANNED, { _tag: "New", seed: "Made before" }]);
    expect([needs, notes]).toEqual([[], []]);
  }),
);

it.effect("goes back to an old session of the engine, and tells it what it missed", () =>
  Effect.gen(function* () {
    const { began, from, notes, returned, sessionId } = yield* planned({
      last: said({ engine: SAILING }),
      beginning: { _tag: "Return", sessionId: OLD, missed: "Plums were said" } as never,
    });
    expect([sessionId, from]).toEqual([OLD, { _tag: "Resume", native: "n-old" }]);
    expect(returned).toEqual([[OLD, { upTo: 7, owes: true }]]);
    expect(began).toEqual([[OLD, "Plums were said"]]);
    expect(notes).toHaveLength(1);
  }),
);

it.effect("says nothing where there is nothing to hand over", () =>
  Effect.gen(function* () {
    const { from, notes, sessionId } = yield* planned({ last: said({ engine: SAILING }) });
    expect([sessionId, from, notes]).toEqual([NEW, { _tag: "New", seed: undefined }, []]);
  }),
);

it.effect("plans anew where another version of the thread was chosen while something was made", () =>
  Effect.gen(function* () {
    const { added, from, needs, notes } = yield* planned({ last: said({ engine: SAILING }), isEditedMeanwhile: true });
    expect(needs).toHaveLength(1);
    // In the one that is shown now, which nobody has said anything in.
    expect(added).toMatchObject([{ branchId: OTHER_BRANCH, told: 0 }]);
    expect([from, notes]).toEqual([{ _tag: "New", seed: undefined }, []]);
  }),
);

it.effect("says what a person can do where nothing runs the agent now", () =>
  Effect.gen(function* () {
    const gone = yield* Effect.flip(planned({}, { ...THREAD, engine: EngineId.make("gone") }));
    expect(gone).toMatchObject({ _tag: "EngineMissing", text: expect.stringContaining("(gone) isn't running") });
  }),
);
