// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, quiet, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, linesIn, make, reportsIn, resultOf, untilMade } from "./support/plain.ts";
import { itemsOf, linkTo } from "./support/threads.ts";

const script = (code: string) => call("codemode", { code });
const startedBy = (id: Thread.ThreadId) => Effect.flatMap(Threads, ({ startedBy: of }) => of(id));

layer(LoftThatStops(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "starts several threads, waits for all, and goes on with their answers, which the agent is not told again",
    () =>
      onServer(
        Effect.gen(function* () {
          const { id } = yield* thread();
          yield* start(
            id,
            script(`
          const started = await Promise.all(["one", "two"].map((task) => tools.start_thread({ title: "boat " + task, task })));
          started.push(await tools.delegate({ title: "boat three", task: "three" }));
          const answers = await tools.wait_for_threads({ threads: started });
          const tasks = ["one", "two", "three"];
          return answers.map(({ title, state, text }, at) => [title, state, text.includes(tasks[at])].join(" ")).join(", ");
        `),
          );
          const items = yield* quiet(id, 0);
          // Whatever was still to come to the agent would come with this at the latest.
          yield* say(id, "and now");
          const seen = { result: resultOf(items), reports: reportsIn(yield* itemsOf(id)) };
          expect(seen.result).toMatchObject({
            isError: false,
            text: "boat one done true, boat two done true, boat three done true",
          });
          expect(seen.reports).toEqual([]);
        }),
      ),
  );

  it.effect("waits for the thread that a link leads to, whatever its title says", () =>
    onServer(
      Effect.gen(function* () {
        const [{ id }, wrong] = [yield* thread(), yield* thread()];
        yield* start(
          id,
          script(`
          const started = await tools.start_thread({ title: "After ${wrong.id}", task: "pier" });
          return (await tools.wait_for_threads({ threads: [started] })).map(({ text }) => text).join();
        `),
        );
        const seen = resultOf(yield* quiet(id, 0));
        expect(seen).toMatchObject({ isError: false, text: expect.stringContaining("pier") });
      }),
    ),
  );

  it.effect("goes on waiting over a restart, and starts nothing twice", () =>
    Effect.gen(function* () {
      const { id, cwd } = yield* onServer(
        Effect.gen(function* () {
          const env = yield* environment((yield* zone).id);
          const asker = yield* thread([env]);
          const task = (name: string) =>
            `$ echo > ${env.cwd}/${name}; ${untilMade(`${env.cwd}/go`)}; echo ${name} is done`;
          yield* start(
            asker.id,
            script(`
          const tasks = ${JSON.stringify([task("north"), task("south")])};
          const started = await Promise.all(tasks.map((task) => tools.delegate({ title: "t", task })));
          const answers = await tools.wait_for_threads({ threads: started });
          return answers.map(({ state }) => state).join(" ");
        `),
          );
          yield* linesIn(`${env.cwd}/north`, 1);
          yield* linesIn(`${env.cwd}/south`, 1);
          return { id: asker.id, cwd: env.cwd };
        }),
      );
      yield* restart();
      const seen = yield* onServer(
        Effect.gen(function* () {
          yield* make(`${cwd}/go`);
          const items = yield* quiet(id, 0);
          return {
            result: resultOf(items),
            reports: reportsIn(items),
            children: (yield* (yield* Threads).children(id)).length,
          };
        }),
      );
      expect(seen.result).toMatchObject({ isError: false, text: "done done" });
      expect(seen.reports).toEqual([]);
      expect(seen.children).toBe(2);
    }),
  );

  it.effect("waits for a thread that nobody asked anything, and takes over what its agent had asked before", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const [asker, other, asked] = [yield* thread([env]), yield* thread([env]), yield* thread([env])];
        yield* start(other.id, `$ echo > ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}`);
        yield* linesIn(`${env.cwd}/log`, 1);
        const message = `$ echo > ${env.cwd}/asked; ${untilMade(`${env.cwd}/go`)}`;
        yield* say(asker.id, call("tell_thread", { thread: linkTo(asked.id), message }));
        yield* linesIn(`${env.cwd}/asked`, 1);
        yield* start(
          asker.id,
          script(`
          const waiting = tools.wait_for_threads({ threads: ${JSON.stringify([linkTo(other.id), linkTo(asked.id)])} });
          await tools.bash({ command: "echo > ${env.cwd}/waits" });
          return (await waiting).map(({ state, text }) => state + ": " + text).join("; ");
        `),
        );
        yield* linesIn(`${env.cwd}/waits`, 1);
        yield* make(`${env.cwd}/go`);
        const items = yield* quiet(asker.id, 0);
        const result = items.map(({ content }) => content).findLast((content) => content._tag === "ToolResult");
        const itself = yield* say(
          asker.id,
          script(`return await tools.wait_for_threads({ threads: ["${linkTo(asker.id)}"] })`),
        );
        const seen = { result, reports: reportsIn(yield* itemsOf(asker.id)), itself: resultOf(itself) };
        // What the demo model says once its command is done.
        expect(seen.result).toMatchObject({
          isError: false,
          text: expect.stringMatching(/^done: Done\..*; done: Done\./),
        });
        expect(seen.reports).toEqual([]);
        expect(seen.itself).toMatchObject({ isError: true });
      }),
    ),
  );

  it.effect("does not wait for the answer to a question that the agent there went on without", () =>
    onServer(
      Effect.gen(function* () {
        const [asks, waits] = [yield* thread(), yield* thread()];
        const questions = [{ name: "Notes", question: "What else?" }];
        yield* say(asks.id, call("ask_person", { questions, wait: false, otherwise: "I go on" }));
        const result = resultOf(
          yield* say(
            waits.id,
            script(`return (await tools.wait_for_threads({ threads: ["${linkTo(asks.id)}"] }))[0].state;`),
          ),
        );
        const { leftCalls } = yield* (yield* Threads).get(asks.id);
        expect(leftCalls).toMatchObject([{ tool: "ask_person" }]);
        expect(result).toMatchObject({ isError: false, text: "done" });
      }),
    ),
  );

  it.effect("wakes nobody with answers that come for a script that a person stopped, until they write again", () =>
    onServer(
      Effect.gen(function* () {
        const env = yield* environment((yield* zone).id);
        const { id } = yield* thread([env]);
        yield* start(
          id,
          script(`
          const quick = await tools.start_thread({ title: "quick", task: "quick" });
          const slow = await tools.start_thread({ title: "slow", task: "$ ${untilMade(`${env.cwd}/go`)}" });
          await tools.wait_for_threads({ threads: [await tools.start_thread({ title: "first", task: "first" })] });
          await tools.bash({ command: "echo > ${env.cwd}/log; sleep 60" });
        `),
        );
        yield* linesIn(`${env.cwd}/log`, 1);
        const quick = (yield* startedBy(id)).find(({ title }) => title === "quick");
        if (quick !== undefined) {
          yield* quiet(quick.id, 0);
        }
        yield* (yield* AgentRunner).stop(id);
        const stopped = reportsIn(yield* quiet(id, 0));
        const position = (yield* itemsOf(id)).at(-1)?.position ?? 0;
        yield* start(id, "go on");
        yield* settled(id, position);
        const seen = { stopped, after: reportsIn(yield* quiet(id, 1)) };
        expect(seen.stopped).toEqual([]);
        expect(seen.after.map(({ title }) => title)).toEqual(["quick"]);
      }),
    ),
  );
});
