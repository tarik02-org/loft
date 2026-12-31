// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { History } from "../src/history/History.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { hastened } from "./support/hastened.ts";
import { environment, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart, runOutside, stopServer } from "./support/loft/loftTest.ts";
import { call, linesIn, make, untilMade } from "./support/plain.ts";

/** The server is off for a while, in which commands print nothing. */
const passSilently = Effect.fnUntraced(function* (minutes = 12) {
  yield* stopServer;
  yield* runOutside(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const passed = sql`make_interval(mins => ${minutes}::integer)`;
      yield* sql`UPDATE terminals SET started_at = started_at - ${passed}`;
      yield* sql`UPDATE terminal_output SET printed_at = printed_at - ${passed}`;
      yield* sql`UPDATE silent_calls SET told_at = told_at - ${passed}`;
    }),
  );
  // What a command has printed meanwhile is read for two seconds before anybody says that it was silent.
  yield* restart({ clock: hastened("2 seconds") });
});

const positionOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return (yield* (yield* Threads).itemsAfter(id, 0)).at(-1)?.position ?? 0;
});
/** A thread with files that say how far its command is, and that let it end. */
const threadHere = Effect.gen(function* () {
  const env = yield* environment((yield* zone).id);
  const created = yield* thread([env]);
  return { thread: created, id: created.id, env, began: `${env.cwd}/began`, go: `${env.cwd}/go` };
});
type Here = Effect.Success<typeof threadHere>;
/** Until what it printed first is kept. */
const printed = ({ thread: created, began }: Here) =>
  Effect.gen(function* () {
    yield* linesIn(began, 1);
    const terminals = yield* Terminals;
    yield* Effect.gen(function* () {
      const all = yield* terminals.commands(created);
      const texts = yield* Effect.forEach(all, ({ id }) => terminals.text(id));
      return texts.join("");
    }).pipe(waitUntil("what the command printed", (text) => text.includes("so far")));
  });
const slowly = ({ began, go }: Here) => `echo so far; echo > ${began}; ${untilMade(go)}; echo tested`;
const liveIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  const live = (yield* ThreadEvents).after(id, null).pipe(
    Stream.filter((event) => event._tag === "Live"),
    Stream.map(({ live: { tools } }) => tools),
    Stream.runHead,
  );
  return (yield* Effect.fromOption(yield* live)).filter(({ isLeft }) => isLeft);
});
const silentIn = (id: Thread.ThreadId) =>
  liveIn(id).pipe(waitUntil("a call that is silent", (tools) => tools.some(({ silence }) => silence !== undefined)));
const outcomesIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "Outcome" ? [content] : []));
const resultsIn = (items: ReadonlyArray<Thread.Item>) =>
  items.flatMap(({ content }) => (content._tag === "ToolResult" ? [content] : []));

// When and how often an agent is told is in `bench.test.ts`. Here a command prints nothing, also over a restart.
layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("has an agent go on without a command that prints nothing for long, and hear what it comes to", () =>
    Effect.gen(function* () {
      const here = yield* onServer(
        Effect.gen(function* () {
          const one = yield* threadHere;
          const position = yield* positionOf(one.id);
          yield* start(one.id, call("bash", { at: one.env.name, command: slowly(one) }));
          yield* printed(one);
          return { ...one, position };
        }),
      );
      yield* passSilently();
      const first = yield* onServer(
        Effect.gen(function* () {
          const items = yield* settled(here.id, here.position);
          return { items, live: yield* silentIn(here.id), position: yield* positionOf(here.id) };
        }),
      );
      yield* passSilently();
      const second = yield* onServer(
        Effect.gen(function* () {
          yield* silentIn(here.id);
          const position = yield* positionOf(here.id);
          yield* make(here.go);
          return { position, items: yield* settled(here.id, position), live: yield* liveIn(here.id) };
        }),
      );
      const [told] = resultsIn(first.items);
      expect(told).toMatchObject({ left: "goesOn", isError: false });
      expect(told?.text).toMatch(/call-1 printed nothing for 1[2-4] minutes[^]*left_call[^]*so far$/);
      expect(first.items.at(-1)?.content._tag).toBe("Assistant");
      expect(first.live).toMatchObject([{ name: "bash", silence: { isInteractive: false } }]);
      // It is silent still, and its agent knows that.
      expect(second.position).toBe(first.position);
      expect(outcomesIn(second.items)).toMatchObject([{ call: "call-1", state: "done", text: "so far\ntested" }]);
      expect(second.live).toEqual([]);
    }),
  );

  it.effect("has an agent hear at once of a question that stands over restarts, and once", () =>
    Effect.gen(function* () {
      const here = yield* onServer(
        Effect.gen(function* () {
          const one = yield* threadHere;
          const position = yield* positionOf(one.id);
          const command = `echo so far; echo > ${one.began}; printf '[sudo] password for mira: '; read -rs word </dev/tty; echo tested`;
          yield* start(one.id, call("bash", { at: one.env.name, command }));
          yield* printed(one);
          return { ...one, position };
        }),
      );
      yield* passSilently(1);
      const first = yield* onServer(
        Effect.gen(function* () {
          const items = yield* settled(here.id, here.position);
          return { items, live: yield* silentIn(here.id), position: yield* positionOf(here.id) };
        }),
      );
      yield* passSilently(1);
      const second = yield* onServer(
        Effect.gen(function* () {
          const live = yield* silentIn(here.id);
          const position = yield* positionOf(here.id);
          const terminals = yield* Terminals;
          const [terminal] = yield* terminals.commands(here.thread);
          yield* terminals.write((yield* Effect.fromNullishOr(terminal)).id, { _tag: "Input", data: "s3cret\r" });
          return { live, position, items: yield* settled(here.id, position) };
        }),
      );
      const [told] = resultsIn(first.items);
      expect(told).toMatchObject({ left: "goesOn", isError: false });
      expect(told?.text).toMatch(/call-1 waits for an answer[^]*so far\n\[sudo\] password for mira:$/);
      expect([first.live, second.live]).toMatchObject([
        [{ silence: { isInteractive: true } }],
        [{ silence: { isInteractive: true } }],
      ]);
      expect(second.position).toBe(first.position);
      expect(outcomesIn(second.items)).toMatchObject([{ state: "done", text: expect.stringMatching(/tested$/) }]);
      expect(JSON.stringify(second.items)).not.toContain("s3cret");
    }),
  );

  it.effect("wakes an agent for a silence in a turn of its own, and leaves the time of the one before", () =>
    Effect.gen(function* () {
      const turnsIn = Effect.fnUntraced(function* (id: Thread.ThreadId) {
        const history = yield* History;
        return (yield* history.turns(yield* history.branch(id), { size: { turns: 9, items: 99 } })).turns;
      });
      const here = yield* onServer(
        Effect.gen(function* () {
          const one = yield* threadHere;
          const position = yield* positionOf(one.id);
          yield* start(one.id, call("bash", { at: one.env.name, command: slowly(one), background: true }));
          yield* settled(one.id, position);
          yield* printed(one);
          return { ...one, position: yield* positionOf(one.id), turns: yield* turnsIn(one.id) };
        }),
      );
      yield* passSilently();
      const after = yield* onServer(
        Effect.gen(function* () {
          yield* settled(here.id, here.position);
          const turns = yield* turnsIn(here.id);
          yield* make(here.go);
          yield* settled(here.id, yield* positionOf(here.id));
          return turns;
        }),
      );
      const asked = here.turns.at(-1);
      expect(after.map(({ ordinal }) => ordinal)).toEqual([
        ...here.turns.map(({ ordinal }) => ordinal),
        (asked?.ordinal ?? 0) + 1,
      ]);
      expect(after.at(-2)).toMatchObject({ endedAt: asked?.endedAt, first: asked?.first });
      expect(after.at(-1)?.items[0]?.content).toMatchObject({ _tag: "Outcome", state: "silent" });
    }),
  );
});
