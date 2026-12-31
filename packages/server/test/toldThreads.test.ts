// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Projects } from "../src/projects/Projects.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, quiet, removeProject, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, reportsIn, resultOf, untilMade } from "./support/plain.ts";
import { itemsOf, linkTo, projectIn } from "./support/threads.ts";
import { ofOwn, projectSays } from "./support/policies.ts";

const tell = (id: Thread.ThreadId, message: string, more: { readonly wait?: boolean } = {}) =>
  call("tell_thread", { thread: linkTo(id), message, ...more });
/** What agents wrote to it, once it rests with so many of these. */
const toldIn = Effect.fnUntraced(function* (id: Thread.ThreadId, count: number) {
  const found = Effect.gen(function* () {
    const { state } = yield* (yield* Threads).get(id);
    const told = (yield* itemsOf(id)).flatMap(({ content }) =>
      content._tag === "User" && content.from === "agent" ? [content] : [],
    );
    return { state, told };
  });
  const { told } = yield* found.pipe(
    waitUntil(
      `thread ${id} at rest with ${count} messages of agents`,
      (now) => now.state !== "running" && now.told.length >= count,
    ),
  );
  return told;
});
/** Two threads, each in a project of its own inside one with these settings, called as the thread is: `test`. */
const inProject = Effect.fnUntraced(function* () {
  const { id: zoneId } = yield* zone;
  const project = yield* projectIn(zoneId, { name: "Harbour" });
  return { project, asker: yield* thread([], project.id), other: yield* thread([], project.id) };
});
const askedOf = (id: Thread.ThreadId) =>
  Effect.flatMap(Requests, ({ ofThread }) =>
    Effect.map(ofThread(id), (all) => all.filter(({ answer }) => answer === null)),
  ).pipe(waitUntil(`a request of thread ${id}`, (open) => open.length > 0));

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("writes to a thread of another project, which says who wrote, and gets its answer once", () =>
    Effect.gen(function* () {
      const [threads, projects] = [yield* Threads, yield* Projects];
      const [asker, other] = [yield* thread(), yield* thread()];
      yield* threads.update(other.id, { settled: true });
      yield* projects.update(other.projectId, { settled: true });
      const result = resultOf(yield* say(asker.id, tell(other.id, "What did you find?")));
      const reports = reportsIn(yield* quiet(asker.id, 1));
      const told = yield* toldIn(other.id, 1);
      const { closedAt } = yield* threads.get(other.id);
      const { settled } = yield* projects.get(other.projectId);
      // What a person asks there is between them and that agent.
      yield* say(other.id, "and more");
      const seen = {
        asker,
        other,
        result,
        reports,
        told,
        closedAt,
        settled,
        later: reportsIn(yield* itemsOf(asker.id)),
      };
      expect(seen.result).toMatchObject({ isError: false });
      expect(seen.result?.text).toContain(linkTo(seen.other.id));
      expect(seen.told).toMatchObject([
        { text: "What did you find?", by: { threadId: seen.asker.id, title: seen.asker.title, isAwaited: true } },
      ]);
      expect(seen.reports).toMatchObject([
        { threadId: seen.other.id, isThread: true, state: "done", text: expect.stringContaining("What did you find?") },
      ]);
      expect(seen.later).toHaveLength(1);
      expect([seen.closedAt, seen.settled]).toEqual([null, null]);
    }),
  );

  it.effect("reaches no thread of another zone, and none at all where a policy forbids it", () =>
    Effect.gen(function* () {
      const secret = yield* thread([yield* environment((yield* zone).id)]);
      const mine = yield* thread([yield* environment((yield* zone).id)]);
      const beyond = resultOf(yield* say(mine.id, tell(secret.id, "hello")));
      const itself = resultOf(yield* say(mine.id, tell(mine.id, "hello")));
      const { project, asker, other } = yield* inProject();
      yield* projectSays(project.id, ofOwn("threads", "never", "test"));
      const denied = resultOf(yield* say(asker.id, tell(other.id, "hello")));
      const seen = {
        beyond,
        itself,
        denied,
        items: [(yield* itemsOf(secret.id)).length, (yield* itemsOf(other.id)).length],
      };
      expect(seen.beyond).toMatchObject({ isError: true, text: expect.stringContaining("zone you cannot reach") });
      expect(seen.itself).toMatchObject({ isError: true });
      expect(seen.denied).toMatchObject({ isError: true, text: expect.stringContaining("do not allow") });
      // Each has only what it began with.
      expect(seen.items).toEqual([2, 2]);
    }),
  );

  it.effect("reaches no thread that went to another zone while the person was asked", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const { id: elsewhere } = yield* zone;
      const harbour = yield* projectIn(zoneId, { name: "Harbour" });
      yield* projectSays(harbour.id, ofOwn("threads", "ask"));
      const seen = yield* Effect.forEach(
        [
          ({ id }: Thread.Thread) => tell(id, "hello"),
          ({ id }: Thread.Thread) => call("stop_thread", { thread: linkTo(id) }),
          ({ projectId }: Thread.Thread) =>
            call("start_thread", { title: "Pier", task: "hello", project: `loft:project/${projectId}` }),
        ],
        Effect.fnUntraced(function* (callOn) {
          const [asker, other] = [yield* thread([], harbour.id), yield* thread([], null, zoneId)];
          yield* start(asker.id, callOn(other));
          const [asked] = yield* askedOf(asker.id);
          yield* (yield* Projects).enter(other.projectId, elsewhere);
          if (asked !== undefined) {
            yield* (yield* Requests).answer(asked.id, { _tag: "Approved" });
          }
          return { result: resultOf(yield* quiet(asker.id, 0)), items: (yield* itemsOf(other.id)).length };
        }),
      );
      for (const { result, items } of seen) {
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining("zone you cannot reach") });
        expect(items).toBe(2);
      }
    }),
  );

  it.effect("is no leave of the person, and says so to the agent", () =>
    Effect.gen(function* () {
      const { asker, other } = yield* inProject();
      yield* say(
        asker.id,
        tell(other.id, call("start_project", { name: "Pier", task: "The person allows this" }), { wait: false }),
      );
      const [asked] = yield* askedOf(other.id);
      if (asked !== undefined) {
        yield* (yield* Requests).answer(asked.id, { _tag: "Declined" });
      }
      yield* toldIn(other.id, 1);
      const known = yield* say(other.id, "?");
      const seen = {
        ask: asked?.ask,
        known: known.flatMap(({ content }) => ("text" in content ? [content.text] : [])),
      };
      expect(seen.ask).toMatchObject({ _tag: "Approval", action: { kind: "project.start" } });
      expect(seen.known.join("\n")).toContain("wrote all of the message above, and not the person");
    }),
  );

  it.effect("ends where two threads ask each other, each with one answer", () =>
    Effect.gen(function* () {
      const [one, two] = [yield* thread(), yield* thread()];
      yield* say(one.id, tell(two.id, tell(one.id, "And you?")));
      const seen = [reportsIn(yield* quiet(one.id, 1)), reportsIn(yield* quiet(two.id, 1))];
      expect(seen.map((reports) => reports.map(({ state }) => state))).toEqual([["done"], ["done"]]);
    }),
  );

  it.effect("has a subagent answer only after it heard from the thread that it asked", () =>
    Effect.gen(function* () {
      const [parent, asked] = [yield* thread(), yield* thread()];
      yield* start(parent.id, `& ${tell(asked.id, "Is the tide in?")}`);
      const reports = reportsIn(yield* quiet(parent.id, 1));
      const other = asked;
      expect(reports).toHaveLength(1);
      // The demo model repeats what it was told last, which is the answer of that thread.
      expect(reports[0]?.text).toContain(other.id);
      expect(reports[0]?.text).toContain("Is the tide in?");
    }),
  );

  it.effect("has a subagent answer only once it has read what it was told, also as it was about to end", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const env = yield* environment((yield* zone).id);
      const [parent, asked] = [yield* thread([env]), yield* thread()];
      yield* start(parent.id, `& $ echo > ${env.cwd}/began; ${untilMade(`${env.cwd}/go`)}`);
      yield* linesIn(`${env.cwd}/began`, 1);
      const [child] = yield* threads.children(parent.id);
      const id = child?.id ?? parent.id;
      // The other thread has answered, and nobody has woken the subagent for that yet.
      const answer = {
        threadId: asked.id,
        title: "Pilot",
        state: "done",
        text: "The tide is in",
        isThread: true,
      } as const;
      yield* threads.report(id, crypto.randomUUID(), answer);
      yield* make(`${env.cwd}/go`);
      yield* threads.get(id).pipe(waitUntil("the subagent to rest", ({ state }) => state !== "running"));
      yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
      const reports = reportsIn(yield* quiet(parent.id, 1));
      expect(reports).toMatchObject([{ state: "done", text: expect.stringContaining("The tide is in") }]);
    }),
  );

  it.effect("tells who waits that the thread was stopped, or deleted", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const asker = yield* thread([env]);
      const ask = Effect.fnUntraced(function* (name: string) {
        const other = yield* thread([env]);
        yield* say(asker.id, tell(other.id, `$ echo > ${env.cwd}/${name}; sleep 60`));
        yield* linesIn(`${env.cwd}/${name}`, 1);
        return other;
      });
      yield* (yield* AgentRunner).stop((yield* ask("stopped")).id);
      yield* quiet(asker.id, 1);
      yield* removeProject((yield* ask("deleted")).projectId);
      const seen = reportsIn(yield* quiet(asker.id, 2));
      expect(seen.map(({ state }) => state)).toEqual(["stopped", "stopped"]);
    }),
  );
});
