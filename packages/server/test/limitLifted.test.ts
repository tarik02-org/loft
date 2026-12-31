// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { Requests } from "../src/access/Requests.ts";
import { History } from "../src/history/History.ts";
import type { Mark } from "../src/history/Mark.ts";
import { ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ThreadInboxLive } from "../src/history/ThreadInboxLive.ts";
import { Threads } from "../src/threads/Threads.ts";
import { programsOver, reaching, tellAs, wake, write } from "./support/kits/outsideAccess.ts";
import type { Access } from "./support/kits/outsideAccess.ts";
import { sessionOf, written } from "./support/kits/writtenThreads.ts";
import { askedBy, environment, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { linkTo } from "./support/threads.ts";

const lift = Effect.fnUntraced(function* (id: Thread.ThreadId, { id: asker }: Access, isLifted = true) {
  yield* (yield* Threads).lift(id, asker, isLifted);
});
const lastOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* (yield* Threads).itemsAfter(id, 0)).at(-1)?.position ?? 0;
});
const lastTurn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const history = yield* History;
  return (yield* history.turns(yield* history.branch(id), { size: { turns: 1, items: 10 } })).turns.at(-1);
});
/** What is asked of a thread, once nothing is any more. */
const askedNoMore = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  yield* (yield* Requests).ofThread(id).pipe(waitUntil(`no card of thread ${id}`, (open) => open.length === 0));
});

/** A thread that no engine runs: what one says of it is written by these. */
const byHand = Effect.gen(function* () {
  const { id, projectId } = yield* written;
  const [history, inbox, session] = [yield* History, yield* ThreadInbox, yield* sessionOf(id)];
  return {
    id,
    projectId,
    /** Whose limits hold as it waits, and as the agent has it. */
    take: Effect.fnUntraced(function* (message: Thread.MessageItem, ceiling: Mark | null = null) {
      yield* inbox.add(id, message, null, { ceiling });
      const before = yield* programsOver(id);
      const messageId = (yield* inbox.waiting(id)).fitting.at(-1)?.id ?? "";
      yield* history.record(session, [{ _tag: "Taken", messageId, nativeId: messageId }]);
      expect(yield* programsOver(id)).toEqual(before);
      return before;
    }),
    end: history.record(session, [{ _tag: "Ended", state: "done" }]),
  };
});
const from = ({ name }: Access) => ({ _tag: "User", text: "Go on", from: "outside", access: name }) as const;

// What an agent may then is in `ceilingsOver.test.ts`.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("a limit that is taken off a turn", (it) => {
  it.effect("stays off as the work goes on by itself, and is there with the next thing they write", () =>
    Effect.gen(function* () {
      const { id, take, end } = yield* byHand;
      const who = yield* reaching([], "read");
      expect(yield* take(from(who), [who])).toEqual([who.name]);
      yield* lift(id, who);
      expect(yield* programsOver(id)).toEqual([]);
      yield* lift(id, who, false);
      expect(yield* programsOver(id)).toEqual([who.name]);
      yield* lift(id, who);
      yield* end;
      const goesOn: ReadonlyArray<Thread.MessageItem> = [
        { _tag: "Wake", happenings: [] },
        { _tag: "Restart", calls: [], said: [] },
        { _tag: "User", text: "It is noon", from: "automation" },
      ];
      for (const message of goesOn) {
        // Whatever it comes of was theirs.
        expect(yield* take(message, [who])).toEqual([]);
        yield* end;
      }
      yield* take({ _tag: "Wake", happenings: [] });
      expect(yield* take(from(who), [who])).toEqual([who.name]);
      yield* lift(id, who);
      yield* end;
      expect(yield* take(from(who), [who])).toEqual([who.name]);
    }).pipe(Effect.provide(ThreadInboxLive)),
  );

  it.effect("is of that one alone, and of a turn that goes on", () =>
    Effect.gen(function* () {
      const { id, take, end } = yield* byHand;
      const [one, other, nobody] = [
        yield* reaching([], "read"),
        yield* reaching([], "read"),
        yield* reaching([], "read"),
      ];
      yield* take(from(one), [one, other]);
      yield* lift(id, one);
      expect(yield* programsOver(id)).toEqual([other.name]);
      expect((yield* lastTurn(id))?.askedBy).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: one.id, isLifted: true }),
          expect.objectContaining({ id: other.id, isLifted: false }),
        ]),
      );
      expect(yield* Effect.flip(lift(id, nobody))).toMatchObject({ _tag: "Rejected" });
      yield* end;
      expect(yield* Effect.flip(lift(id, other))).toMatchObject({ _tag: "Rejected" });
      expect(yield* programsOver(id)).toEqual([other.name]);
    }).pipe(Effect.provide(ThreadInboxLive)),
  );

  it.effect("has what is asked go on at once, in its subagents too", () =>
    Effect.gen(function* () {
      const at = yield* thread([yield* environment((yield* zone).id)]);
      const who = yield* reaching([at], "colleague");
      const position = yield* lastOf(at.id);
      const task = "$ echo below";
      const code = `
        await tools.delegate(${JSON.stringify({ title: "helper", task })});
        return (await tools.bash({ command: "echo above" })).output;
      `;
      yield* write(who, at.id, call("codemode", { code }));
      yield* askedBy(at.id);
      const [child] = yield* (yield* Threads).children(at.id);
      const { id: below } = yield* Effect.fromNullishOr(child);
      yield* askedBy(below);
      yield* lift(at.id, who);
      yield* Effect.forEach([at.id, below], askedNoMore);
      expect(resultOf(yield* settled(below, 0))?.text).toContain("below");
      expect(resultOf(yield* settled(at.id, position))?.text).toContain("above");
    }),
  );

  it.effect("goes along to what the agent begins, and to no thread that was there", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const env = yield* environment((yield* zone).id);
      const [at, other] = [yield* thread([env]), yield* thread([env])];
      const who = yield* reaching([at, other], "colleague");
      const first = yield* lastOf(at.id);
      yield* write(who, at.id, "$ echo one");
      yield* askedBy(at.id);
      yield* lift(at.id, who);
      yield* settled(at.id, first);
      const told = yield* lastOf(other.id);
      for (const text of [
        call("start_thread", { title: "New", task: "Go", wait: false }),
        call("tell_thread", { thread: linkTo(other.id), message: "Look", wait: false }),
      ]) {
        const position = yield* lastOf(at.id);
        yield* threads.enqueue(at.id, { source: "automation", text, ceiling: null });
        yield* wake(at.id);
        yield* settled(at.id, position);
      }
      yield* settled(other.id, told);
      const [begun] = yield* threads.startedBy(at.id);
      expect(yield* programsOver((yield* Effect.fromNullishOr(begun)).id)).toEqual([]);
      expect(yield* programsOver(other.id)).toEqual([who.name]);
      expect(yield* programsOver(at.id)).toEqual([]);
      yield* tellAs(who, at.id, "?");
      expect(yield* programsOver(at.id)).toEqual([who.name]);
    }),
  );
});
