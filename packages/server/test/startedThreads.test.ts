// @module-tag database
import { mentionHref } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedBy, environment, quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, programEnd, reportsIn, resultOf } from "./support/plain.ts";
import { itemsOf, linkTo, startedBy } from "./support/threads.ts";
import { ofOwn, projectSays } from "./support/policies.ts";

const atRest = (id: Thread.ThreadId) =>
  Effect.flatMap(Threads, ({ get }) => get(id)).pipe(
    waitUntil(`thread ${id} at rest`, ({ state }) => state !== "running"),
  );
/** Two projects of one zone, with a thread in one of its own, called `test`, inside the first. */
const harbour = Effect.fnUntraced(function* () {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const projects = yield* Projects;
  const project = (name: string) => projects.make({ parentId: null, zoneId, name, settings: {} });
  const [here, there] = [yield* project("Harbour"), yield* project("Lighthouse")];
  return { env, there, asker: yield* thread([env], here.id) };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("asks before starting in a sibling project that can run commands without asking", () =>
    Effect.gen(function* () {
      const { asker } = yield* harbour();
      const { parentId } = yield* (yield* Projects).get(asker.projectId);
      const other = yield* thread([], parentId);
      yield* projectSays(asker.projectId, ofOwn("commands", "ask", "dock"));
      const project = mentionHref({ kind: "project", id: other.projectId });
      yield* start(asker.id, call("start_thread", { title: "Dock", task: "test", project }));
      const request = yield* Effect.fromNullishOr((yield* askedBy(asker.id))[0]);
      expect(request.ask).toMatchObject({ action: { kind: "thread.escalate" } });
      yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
      expect(yield* startedBy(asker.id)).toEqual([]);
    }),
  );

  it.effect("starts a thread in another project, which says who began it, and hears of its outcome once", () =>
    Effect.gen(function* () {
      const { there, asker } = yield* harbour();
      yield* projectSays(asker.projectId, ofOwn("thread.send", "allow", there.id));
      const input = {
        title: "Lamp",
        task: "Is the lamp lit?",
        project: mentionHref({ kind: "project", id: there.id }),
      };
      const result = resultOf(yield* say(asker.id, call("start_thread", input)));
      const reports = reportsIn(yield* quiet(asker.id, 1));
      const [started] = yield* startedBy(asker.id);
      const items = started === undefined ? [] : yield* itemsOf(started.id);
      const nested =
        started === undefined
          ? undefined
          : resultOf(yield* say(started.id, call("start_thread", { title: "Deeper", task: "hello" })));
      const seen = { there, asker, started, result, reports, first: items[0]?.content, nested };
      expect(seen.started).toMatchObject({ projectId: seen.there.id, title: "Lamp", parent: null });
      expect(seen.result).toMatchObject({ isError: false });
      expect(seen.result?.text).toContain(seen.started?.id);
      expect(seen.first).toMatchObject({
        text: "Is the lamp lit?",
        from: "agent",
        by: { threadId: seen.asker.id, isAwaited: true },
      });
      expect(seen.reports).toMatchObject([
        { threadId: seen.started?.id, isThread: true, title: "Lamp", state: "done" },
      ]);
      // One that was started so is asked for one thing, and starts none itself.
      expect(seen.nested?.isError).not.toBe(false);
    }),
  );

  it.effect("starts one beside itself without a word of the project, and starts and stops none where it must not", () =>
    Effect.gen(function* () {
      const { there, asker } = yield* harbour();
      const { projectId } = asker;
      yield* projectSays(projectId, ofOwn("threads", "never", "Lighthouse"));
      const project = mentionHref({ kind: "project", id: there.id });
      const denied = resultOf(yield* say(asker.id, call("start_thread", { title: "No", task: "hello", project })));
      const stranger = yield* thread([yield* environment((yield* zone).id)]);
      const beyond = resultOf(yield* say(stranger.id, call("start_thread", { title: "No", task: "hello", project })));
      yield* say(asker.id, call("start_thread", { title: "Beside", task: "hello", wait: false }));
      const [started] = yield* startedBy(asker.id);
      if (started !== undefined) {
        // It reports before it rests.
        yield* atRest(started.id);
      }
      const other = yield* thread([], there.id);
      yield* projectSays(projectId, ofOwn("threads", "never", "test"));
      const mayNotStop = resultOf(yield* say(asker.id, call("stop_thread", { thread: linkTo(other.id) })));
      const seen = { asker, denied, mayNotStop, beyond, started, reports: reportsIn(yield* itemsOf(asker.id)) };
      for (const refused of [seen.denied, seen.mayNotStop]) {
        expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("do not allow") });
      }
      expect(seen.beyond).toMatchObject({ isError: true, text: expect.stringContaining("zone you cannot reach") });
      expect(seen.started).toMatchObject({ projectId: seen.asker.projectId, title: "Beside" });
      expect(seen.reports).toEqual([]);
    }),
  );

  it.effect("stops a thread that it started, and hears nothing of it any more", () =>
    Effect.gen(function* () {
      const { env, asker } = yield* harbour();
      const task = `$ cd ${env.cwd}; echo $$ > pid; echo > log; sleep 60`;
      yield* say(asker.id, call("start_thread", { title: "Long", task }));
      yield* linesIn(`${env.cwd}/log`, 1);
      const [started] = yield* startedBy(asker.id);
      const link = started === undefined ? "" : linkTo(started.id);
      const result = resultOf(yield* say(asker.id, call("stop_thread", { thread: link })));
      const isOver = yield* programEnd(`${env.cwd}/pid`);
      if (started !== undefined) {
        yield* atRest(started.id);
      }
      const again = resultOf(yield* say(asker.id, call("stop_thread", { thread: link })));
      const seen = { result, isOver, again, reports: reportsIn(yield* itemsOf(asker.id)) };
      expect(seen.result).toMatchObject({ isError: false, text: expect.stringContaining("Stopped") });
      expect(seen.isOver).toBe(true);
      expect(seen.again).toMatchObject({ isError: false, text: expect.stringContaining("was not at work") });
      expect(seen.reports).toEqual([]);
    }),
  );
});
