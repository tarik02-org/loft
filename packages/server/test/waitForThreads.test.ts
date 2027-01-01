// @module-tag database
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { reaching, tellAs } from "./support/kits/outsideAccess.ts";
import { askedFor, environment, quiet, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, linesIn, make, reportsIn, resultOf, untilMade } from "./support/plain.ts";
import { childrenOf, itemsOf, linkTo, startedBy } from "./support/threads.ts";

const script = (code: string) => call("codemode", { code });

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

  it.effect("leaves a bound answer for the agent if a later read in the batch fails", () =>
    onServer(
      Effect.gen(function* () {
        const asker = yield* thread();
        const other = yield* thread([], asker.projectId);
        yield* tellAs(yield* reaching([other]), other.id, "The pier is closed");
        yield* start(
          asker.id,
          script(`
          const task = await tools.delegate({title: "weather", task: "Clear skies"});
          return await tools.wait_for_threads({threads: [task, "${linkTo(other.id)}"]});
        `),
        );
        const result = resultOf(yield* quiet(asker.id, 0));
        expect(result?.text).toContain("limits of the turn");
        yield* say(asker.id, "and now");
        expect(reportsIn(yield* itemsOf(asker.id))).toMatchObject([
          { title: "weather", text: expect.stringContaining("Clear skies") },
        ]);
      }),
    ),
  );

  it.effect("asks before returning the last words of an unrelated thread, even with a made-up start result", () =>
    onServer(
      Effect.gen(function* () {
        const asker = yield* thread();
        const other = yield* thread();
        yield* say(other.id, "= the pier is closed");
        const request = yield* askedFor(
          asker.id,
          script(`return await tools.wait_for_threads({threads: [{thread: "${linkTo(other.id)}"}]});`),
        );
        yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
        const result = resultOf(yield* quiet(asker.id, 0));
        expect(result?.isError).toBe(true);
        expect(result?.text).not.toContain("the pier is closed");
      }),
    ),
  );

  it.effect("asks only once to read an unrelated answer even when it rechecks the thread", () =>
    onServer(
      Effect.gen(function* () {
        const asker = yield* thread();
        const other = yield* thread();
        yield* say(other.id, "= the tide is in");
        const request = yield* askedFor(
          asker.id,
          script(`return (await tools.wait_for_threads({threads: ["${linkTo(other.id)}"]}))[0].text;`),
        );
        yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
        const result = resultOf(yield* quiet(asker.id, 0));
        expect(result).toMatchObject({ isError: false, text: expect.stringContaining("the tide is in") });
      }),
    ),
  );

  it.effect("takes an approved send's own answer without opening the rest of the unrelated thread", () =>
    onServer(
      Effect.gen(function* () {
        const asker = yield* thread();
        const other = yield* thread();
        const request = yield* askedFor(
          asker.id,
          script(`
        const told = await tools.tell_thread({thread: "${linkTo(other.id)}", message: "Look at the pier"});
        return (await tools.wait_for_threads({threads: [told]}))[0].text;`),
        );
        yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
        const result = resultOf(yield* quiet(asker.id, 0));
        expect(result?.text).toContain("Look at the pier");
        yield* say(other.id, "= the pier is closed");
        const again = resultOf(
          yield* say(
            asker.id,
            script(`return (await tools.wait_for_threads({threads: ["${linkTo(other.id)}"]}))[0].text;`),
          ),
        );
        expect(again?.text).toBe(result?.text);
        expect(again?.text).not.toContain("the pier is closed");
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
            children: (yield* childrenOf(id)).length,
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
        const asker = yield* thread([env]);
        const [other, asked] = [yield* thread([env], asker.projectId), yield* thread([env], asker.projectId)];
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
        const asks = yield* thread();
        const waits = yield* thread([], asks.projectId);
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
