import type { EngineSessionId } from "@loft/domain/Engine";
import type { BranchId, ThreadId } from "@loft/domain/Thread";
import { INSTRUCTIONS_CONTEXT_ID } from "@loft/domain/ThreadContext";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import type { ContextQueries } from "../../../src/context/ContextsLive.ts";
import type { SaidAt } from "../../../src/context/ContextStoreTest.ts";
import { INSTRUCTIONS_ORDER, INSTRUCTIONS_PREFIX, LOFT } from "../../../src/context/part.ts";
import type { Part } from "../../../src/context/part.ts";

export interface Conversation {
  readonly id: ThreadId;
  readonly branchId: BranchId;
}

/** Makes the conversations that contexts go by. */
export class ContextGround extends Context.Service<
  ContextGround,
  {
    readonly thread: Effect.Effect<Conversation>;
    readonly session: (id: ThreadId) => Effect.Effect<EngineSessionId>;
    /** Has the thread show this next. Answers with its position. */
    readonly says: (thread: Conversation, said: Omit<SaidAt, "at" | "position">) => Effect.Effect<number>;
    readonly pass: (minutes: number) => Effect.Effect<void>;
  }
>()("@loft/server/test/ContextGround") {}

const partOf = (id: string, text = `Text of ${id}`): Part => ({ id, source: LOFT, title: `Title ${id}`, text });
const knows = (id: string, known: number) => ({ ...partOf(id, ""), known });
const broken = (id: string) => ({ id, source: LOFT, title: `Title ${id}`, problem: "failed" }) as const;
const news = (more: Partial<Parameters<ContextQueries["tell"]>[1]>) => ({
  told: [],
  leftOut: [],
  gone: [],
  ...more,
});
const textOf = (bytes: Uint8Array | null | undefined) => bytes && new TextDecoder().decode(bytes);

/** What a store of contexts promises, wherever it keeps them. */
export const contextStoreContract = <E, R>(
  where: Layer.Layer<ContextGround | R, E>,
  contexts: Effect.Effect<ContextQueries, never, R>,
) => {
  layer(where)("a store of what sessions were told", (it) => {
    /** A thread with a session, and what that is told as a list of `id: text`. */
    const begin = Effect.gen(function* () {
      const [store, ground] = [yield* contexts, yield* ContextGround];
      const thread = yield* ground.thread;
      const sessionId = yield* ground.session(thread.id);
      const known = Effect.map(store.toldFrom(sessionId, 0), (all) =>
        all.map(({ id, bytes }) => `${id}: ${textOf(bytes)}`),
      );
      return { store, ground, thread, sessionId, known };
    });

    it.effect("has all that stands in a place, in the order that it was given, until that is replaced", () =>
      Effect.gen(function* () {
        const { store, sessionId } = yield* begin;
        const [rules, notes, more] = [partOf("z/rules"), partOf("a/notes"), partOf("m/more")];
        const tools = { ...partOf("loft", "Žluť"), isDeferred: true };
        yield* store.replace(sessionId, "tools", [tools]);
        yield* store.replace(sessionId, "instructions", [rules, notes, broken("b/late")]);
        yield* store.add(sessionId, "beginning", [{ ...partOf("record"), handover: { way: "whole" } }]);
        const first = yield* store.shown(sessionId, 0);
        yield* store.replace(sessionId, "instructions", [more, rules]);
        const second = yield* store.shown(sessionId, 0);
        expect(first.map(({ place, id, state, problem }) => [place, id, state, problem])).toEqual([
          ["instructions", "z/rules", "here", null],
          ["instructions", "a/notes", "here", null],
          ["instructions", "b/late", "here", "failed"],
          ["tools", "loft", "deferred", null],
          ["beginning", "record", "here", null],
        ]);
        // In bytes, not in letters.
        expect(first.map(({ size }) => size)).toEqual([15, 15, 0, 6, 14]);
        expect(first.at(-1)).toMatchObject({ source: LOFT, title: "Title record", handover: { way: "whole" } });
        expect(second.map(({ id }) => id)).toEqual(["m/more", "z/rules", "loft", "record"]);
        expect(textOf(yield* store.text(sessionId, "instructions", "m/more"))).toBe("Text of m/more");
        expect(yield* store.text(sessionId, "instructions", "a/notes")).toBeUndefined();
        expect(yield* store.text(sessionId, "message", "m/more")).toBeUndefined();
        expect((yield* store.all).filter((one) => one.sessionId === sessionId)).toHaveLength(4);
      }),
    );

    it.effect("reads back custom instruction parts from a session prompt, or undefined before instructed", () =>
      Effect.gen(function* () {
        const { store, sessionId } = yield* begin;
        expect(yield* store.instructions(sessionId)).toBeUndefined();

        yield* store.replace(sessionId, "instructions", [partOf("loft/basics")]);
        expect(yield* store.instructions(sessionId)).toEqual([]);

        const order = partOf(INSTRUCTIONS_ORDER, "Widest first.");
        const global = partOf(`${INSTRUCTIONS_PREFIX}global`, "# Instructions: for everything\n\nBe kind.");
        const project = partOf(`${INSTRUCTIONS_PREFIX}project/p1`, "# Instructions: project App\n\nBe brief.");
        yield* store.replace(sessionId, "instructions", [partOf("loft/basics"), order, global, project]);

        expect(yield* store.instructions(sessionId)).toEqual([order, global, project]);
      }),
    );

    it.effect("keeps what went with a message until it is something else, or over", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId, known } = yield* begin;
        const from = Effect.fnUntraced(function* (position: number) {
          return (yield* store.toldFrom(sessionId, position)).map(({ id }) => id);
        });
        yield* ground.says(thread, { kind: "User" });
        yield* store.tell(sessionId, news({ told: [partOf("a"), partOf("b")] }));
        const second = yield* ground.says(thread, { kind: "User" });
        yield* store.tell(sessionId, news({ told: [partOf("a", "Another")] }));
        const [both, later] = [yield* known, yield* from(second)];
        yield* store.tell(sessionId, news({ gone: ["b"] }));
        const left = yield* known;
        yield* store.forgetFrom(sessionId, second);
        expect(both).toEqual(["a: Another", "b: Text of b"]);
        expect(later).toEqual(["a"]);
        expect(left).toEqual(["a: Another"]);
        expect(yield* known).toEqual([]);
      }),
    );

    it.effect("keeps what is known with what was told, also where nothing was, and shows only what was told", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId } = yield* begin;
        const changed = (text: string, known: number) => news({ told: [{ ...partOf("a", text), known: { known } }] });
        const state = Effect.map(store.toldFrom(sessionId, 2), (all) =>
          all.map(({ bytes, isSummedUp, known }) => [textOf(bytes) ?? null, isSummedUp, known]),
        );
        const shown = Effect.map(store.shown(sessionId, 0), (all) =>
          all.map(({ size, problem, handover }) => [size, problem, handover]),
        );
        const seen: Array<unknown> = [];
        const tells = Effect.fnUntraced(function* (what: ReturnType<typeof news>) {
          yield* store.tell(sessionId, what);
          seen.push([yield* state, yield* shown]);
        });
        yield* ground.says(thread, { kind: "User" });
        yield* tells(changed("", 1));
        yield* tells(changed("News", 2));
        yield* ground.says(thread, { kind: "User" });
        yield* tells(changed("", 3));
        yield* tells(news({ leftOut: [broken("a")] }));
        yield* tells(changed("More", 4));
        const other = yield* ground.session((yield* ground.thread).id);
        yield* store.inherit({ from: sessionId, to: other, position: 3 });
        expect(seen).toEqual([
          [[[null, true, { known: 1 }]], []],
          [[[null, true, { known: 2 }]], [[4, null, null]]],
          [[[null, true, { known: 3 }]], [[4, null, null]]],
          [[[null, true, { known: 3 }]], [[4, "failed", null]]],
          [[["More", false, { known: 4 }]], [[4, null, null]]],
        ]);
        // One that comes after it in the same thread begins with that, and has none of the words.
        const next = yield* ground.session(thread.id);
        const begins = yield* store.toldFrom(next, 0);
        yield* store.tell(next, changed("", 5));
        expect(yield* store.toldFrom(other, 0)).toMatchObject([{ id: "a", known: { known: 4 } }]);
        expect(begins).toMatchObject([{ id: "a", bytes: null, isSummedUp: true, known: { known: 4 } }]);
        expect(yield* store.toldFrom(next, 0)).toMatchObject([{ isSummedUp: false, known: { known: 5 } }]);
        expect(yield* state).toEqual([["More", false, { known: 4 }]]);
      }),
    );

    it.effect("knows as before what went with a message that was lost, or that another branch does not have", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId } = yield* begin;
        const tells = (text: string, known: number) =>
          store.tell(sessionId, news({ told: [{ ...partOf("a", text), known }] }));
        const has = (id = sessionId) =>
          Effect.map(store.toldFrom(id, 0), (all) => all.map((one) => [textOf(one.bytes) ?? null, one.known]));
        const first = yield* ground.says(thread, { kind: "User" });
        yield* tells("All of it", 1);
        const second = yield* ground.says(thread, { kind: "User" });
        yield* tells("News", 2);
        // These went with two messages that the agent had not taken yet, and are lost together.
        yield* tells("More", 3);
        yield* tells("", 4);
        const other = yield* ground.session((yield* ground.thread).id);
        yield* store.inherit({ from: sessionId, to: other, position: first });
        const forked = yield* has(other);
        // It was still queued as it was told, right behind the answer that an edit of it goes back to.
        const edited = yield* ground.session((yield* ground.thread).id);
        yield* store.inherit({ from: sessionId, to: edited, position: second });
        const queued = yield* has(edited);
        yield* store.forgetFrom(sessionId, second);
        const lost = yield* has();
        yield* store.forgetFrom(sessionId, first);
        const twice = yield* has();
        // What was told at first is all there is, so it is told again.
        const next = yield* ground.session((yield* ground.thread).id);
        yield* store.tell(next, news({ told: [{ ...partOf("a"), known: 1 }] }));
        yield* store.forgetFrom(next, 0);
        expect({ forked, queued, lost, twice, all: yield* has(next) }).toEqual({
          forked: [[null, 1]],
          queued: [[null, 1]],
          lost: [[null, 1]],
          twice: [[null, 1]],
          all: [],
        });
      }),
    );

    it.effect("begins with what was known last of each thing, whichever session that was", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId } = yield* begin;
        yield* ground.says(thread, { kind: "User" });
        yield* store.tell(sessionId, news({ told: [knows("a", 1), knows("b", 1)] }));
        yield* store.tell(yield* ground.session(thread.id), news({ told: [knows("b", 2)] }));
        // One that failed before it was told anything.
        yield* ground.session(thread.id);
        const last = yield* ground.session(thread.id);
        yield* store.tell(last, news({ leftOut: [broken("a")] }));
        expect(yield* store.toldFrom(last, 0)).toMatchObject([
          { id: "a", isSummedUp: true, known: 1 },
          { id: "b", isSummedUp: true, known: 2 },
        ]);
      }),
    );

    it.effect("says what could not be asked for, beside what the session has of it from before", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId, known } = yield* begin;
        const problems = Effect.map(store.shown(sessionId, 0), (all) => all.map(({ id, problem }) => [id, problem]));
        yield* ground.says(thread, { kind: "User" });
        yield* store.tell(sessionId, news({ told: [partOf("a")], leftOut: [broken("b")] }));
        const [first, second] = [yield* problems, yield* ground.says(thread, { kind: "User" })];
        yield* store.tell(sessionId, news({ leftOut: [broken("a")] }));
        const [again, has, from] = [yield* problems, yield* known, yield* store.toldFrom(sessionId, second)];
        yield* store.tell(sessionId, news({}));
        expect(first).toEqual([
          ["a", null],
          ["b", "failed"],
        ]);
        // Nothing of the other one is there or was, so there is nothing to say of it.
        expect(again).toEqual([["a", "failed"]]);
        expect(has).toEqual(["a: Text of a"]);
        // It was told with the first message, and not again.
        expect(from).toEqual([]);
        expect(yield* problems).toEqual([["a", null]]);
      }),
    );

    it.effect("says when something was told, which is not again where it stayed the same", () =>
      Effect.gen(function* () {
        const { store, ground, sessionId } = yield* begin;
        const times = Effect.map(store.shown(sessionId, 0), (all) => all.map(({ toldAt }) => toldAt));
        yield* store.replace(sessionId, "instructions", [partOf("a"), partOf("b")]);
        yield* ground.pass(10);
        const before = yield* times;
        yield* store.replace(sessionId, "instructions", [partOf("a"), partOf("b", "Another")]);
        const after = yield* times;
        const passed = after.map((time, at) => Math.round((time - (before[at] ?? 0)) / 60_000));
        expect(passed).toEqual([0, 10]);
      }),
    );

    it.effect("gives another session what one was told until a position, and not what stands there anyway", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId: from } = yield* begin;
        const to = yield* ground.session((yield* ground.thread).id);
        yield* store.replace(from, "instructions", [partOf("rules")]);
        yield* store.add(from, "beginning", [partOf("record")]);
        const position = yield* ground.says(thread, { kind: "User" });
        yield* store.tell(from, news({ told: [partOf("early")], leftOut: [broken("broken")] }));
        yield* ground.says(thread, { kind: "User" });
        yield* store.tell(from, news({ told: [partOf("late")] }));
        yield* store.inherit({ to, from, position });
        yield* store.inherit({ to, from, position });
        const summedUp = yield* store.shown(to, position + 1);
        expect(summedUp.map(({ id, state }) => [id, state])).toEqual([
          ["record", "summedUp"],
          ["early", "summedUp"],
        ]);
      }),
    );

    it.effect("knows where in a conversation what an agent has begins anew", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId } = yield* begin;
        const nothing = [yield* store.revision(thread.id), yield* store.lastSaid(thread.id)];
        const messageId = crypto.randomUUID();
        const first = yield* ground.says(thread, { kind: "User" });
        const answer = yield* ground.says(thread, { kind: "Assistant", sessionId });
        const summary = yield* ground.says(thread, { kind: "Compaction", keepsFrom: answer });
        const last = yield* ground.says(thread, { kind: "User", messageId });
        const note = yield* ground.says(thread, { kind: "ToolResult", sessionId });
        expect(nothing).toEqual([{ branchId: thread.branchId, position: 0 }, undefined]);
        expect(yield* store.revision(thread.id)).toEqual({ branchId: thread.branchId, position: note });
        expect(yield* store.lastSaid(thread.id)).toEqual(expect.any(Number));
        expect(yield* store.marks(thread.branchId, 0)).toEqual([
          { kind: "User", position: last, keepsFrom: null },
          { kind: "Compaction", position: summary, keepsFrom: answer },
          { kind: "User", position: first, keepsFrom: null },
        ]);
        expect(yield* store.marks(thread.branchId, summary)).toHaveLength(1);
        expect(yield* store.countSpoken(thread.branchId, last)).toBe(2);
        expect(yield* store.messageAt(thread.id, thread.branchId, last)).toMatchObject({
          before: first,
          id: messageId,
        });
        expect(yield* store.messageAt(thread.id, thread.branchId, answer)).toMatchObject({ before: first, id: null });
      }),
    );

    it.effect("reads just the knowledge of one part across compaction", () =>
      Effect.gen(function* () {
        const { store, ground, thread, sessionId } = yield* begin;
        const pos1 = yield* ground.says(thread, { kind: "User" });
        yield* store.tell(
          sessionId,
          news({
            told: [
              {
                id: INSTRUCTIONS_CONTEXT_ID,
                source: LOFT,
                title: "Instructions",
                text: "# Instructions\n\nRule 1.",
                known: [{ kind: "project", id: "p", value: "Rule 1." }],
              },
              { id: "other/part", source: LOFT, title: "Other", text: "Unrelated text", known: { v: 1 } },
            ],
          }),
        );

        expect(yield* store.knownPart(sessionId, INSTRUCTIONS_CONTEXT_ID, 0)).toEqual({
          known: [{ kind: "project", id: "p", value: "Rule 1." }],
          isSummedUp: false,
        });
        expect(yield* store.knownPart(sessionId, INSTRUCTIONS_CONTEXT_ID, pos1 + 1)).toEqual({
          known: [{ kind: "project", id: "p", value: "Rule 1." }],
          isSummedUp: true,
        });
      }),
    );
  });
};
