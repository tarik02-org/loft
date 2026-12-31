// @module-tag database
import { mentionHref } from "@loft/domain/Mention";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { FORGE_ADDRESS, aPull, fakeForgePlugin, pulls, resetForge } from "@loft/plugin-coding/testing/fakeForge";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import * as Effect from "effect/Effect";
import { afterEach, expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { deleteProject } from "../src/actions/deleteProject.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { account, codingApp, untilSome, working } from "./support/kits/forgeKit.ts";
import { quiet, say, start, thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, resultOf, texts, untilMade } from "./support/plain.ts";
import { ofOwn, ofSet } from "./support/policies.ts";

afterEach(resetForge);

/** How often the answer has that a pull request was merged: this model says all that it has. */
const heardIn = (items: Parameters<typeof texts>[0], number: number) =>
  (texts(items).at(-1) ?? "").split(`Merged by the person: acme/app#${number}\n`).length - 1;
const project = (name: string, of: { readonly projectId: string }) =>
  `[@${name}](${mentionHref({ kind: "project", id: of.projectId })})`;

// What is told of each, and when, is in `since.test.ts`, `startedSince.test.ts` and `links.test.ts`. Here all of it goes
// through the database, and comes to an agent with the message of a person.
layer(LoftTest({ plugins: [codingPlugin, fakeForgePlugin, codingApp.plugin] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("tells an agent with the next message what the person did with what it started or spoke of, once", () =>
    Effect.gen(function* () {
      const lines = [ofOwn("projects", "allow"), ofOwn("threads", "allow"), ofSet("pulls", "allow")];
      const { id, projectId, zoneId, cwd } = yield* working({ kinds: [], lines });
      const { id: accountId } = yield* account(zoneId);
      const [threads, projects, runner] = [yield* Threads, yield* Projects, yield* AgentRunner];
      const { links, spoken } = yield* codingApp.services;
      const ref = (number: number) => ({ accountId, repository: "acme/app", kind: "pull" as const, number });
      const [environment] = (yield* projects.equipped(projectId)).environments;
      const begin = Effect.fnUntraced(function* (name: string, task = "Answer with done") {
        const environments = [environment?.name];
        yield* say(id, call("start_project", { name, task, environments, wait: false }));
        const all = yield* threads.startedBy(id);
        return yield* Effect.fromNullishOr(all.find(({ title }) => title === name));
      });
      const atWork = `$ echo on >> ${cwd}/log; ${untilMade(`${cwd}/never`)}`;
      const [tides, lamp] = [yield* begin("Tides"), yield* begin("Lamp")];
      const [pier, quay] = [yield* begin("Pier", atWork), yield* begin("Quay", atWork)];
      yield* linesIn(`${cwd}/log`, 2);
      const link = Effect.fnUntraced(function* (of: ThreadId, number: number) {
        pulls.set(number, aPull(number));
        yield* links.add(of, ref(number), "person");
      });
      yield* link(tides.id, 5);
      yield* link(lamp.id, 6);
      yield* link(id, 7);
      yield* say(id, `Look at ${FORGE_ADDRESS}/acme/app/pull/6`);
      yield* untilSome("what was spoken of", spoken.ofThread(id));
      yield* say(id, "?");

      yield* links.merge(ref(5), {});
      yield* links.merge(ref(6), {});
      yield* projects.update(tides.projectId, { settled: true });
      yield* deleteProject(lamp.projectId);
      yield* runner.stop(pier.id);
      const stopping = yield* say(id, call("stop_thread", { thread: mentionHref({ kind: "thread", id: quay.id }) }));
      yield* threads.update(quay.id, { settled: true });
      yield* threads.get(pier.id).pipe(waitUntil("its end", ({ state }) => state !== "running"));
      yield* say(id, "?");
      // This model answers with all that it was ever told.
      const told = texts(yield* say(id, "?")).at(-1) ?? "";

      const times = (line: string) => told.split(`\n- ${line}\n`).length - 1;
      expect(resultOf(stopping)).toMatchObject({ isError: false });
      expect(
        [
          "Merged by the person: acme/app#5, #6",
          `Deleted by the person: ${project("Lamp", lamp)}`,
          `Stopped: ${project("Pier", pier)}`,
          `Settled by the person: ${project("Tides", tides)}`,
          // It was that later, and alone. That its agent was stopped is known to the one who did it.
          `Settled by the person: [@Quay](${mentionHref({ kind: "thread", id: quay.id })})`,
        ].map(times),
      ).toEqual([1, 1, 1, 1, 1]);
    }),
  );

  it.effect("tells it with the next message where the person stopped the agent before it had it, or edits that", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* working({ kinds: [] });
      const { id: accountId } = yield* account(zoneId);
      const [threads, runner] = [yield* Threads, yield* AgentRunner];
      const { links, spoken } = yield* codingApp.services;
      const other = yield* thread([], null, zoneId);
      const merge = Effect.fnUntraced(function* (number: number) {
        yield* links.merge({ accountId, repository: "acme/app", kind: "pull", number }, {});
      });
      for (const number of [8, 9]) {
        pulls.set(number, aPull(number));
      }
      yield* say(id, `Look at ${FORGE_ADDRESS}/acme/app/pull/8 and ${FORGE_ADDRESS}/acme/app/pull/9`);
      yield* untilSome("what was spoken of", spoken.ofThread(id), 2);
      for (const number of [8, 9]) {
        yield* links.add(other.id, { accountId, repository: "acme/app", kind: "pull", number }, "person");
      }
      yield* say(id, "?");

      // It is handed over while the agent still speaks, which takes it only after that.
      yield* start(id, `= ${"Still at it. ".repeat(20_000)}`);
      yield* threads.get(id).pipe(waitUntil("the agent to work", ({ state }) => state === "running"));
      yield* merge(8);
      yield* start(id, "And this?");
      yield* threads.pending(id).pipe(waitUntil("the message to be handed over", (all) => all.length === 0));
      yield* runner.stop(id);
      expect((yield* threads.get(id)).held).toBe(1);
      yield* threads.get(id).pipe(waitUntil("its end", ({ state }) => state !== "running"));
      const afterStop = heardIn(yield* say(id, "?"), 8);

      yield* merge(9);
      const read = yield* say(id, "?");
      const position = read.find(({ content }) => content._tag === "User")?.position ?? 0;
      yield* threads.edit(id, { position, message: { text: "?", attachmentIds: [] } });
      yield* runner.wake(id);
      const edited = yield* quiet(id, 0);
      expect([afterStop, heardIn(read, 9), heardIn(edited, 9)]).toEqual([1, 1, 1]);
    }),
  );
});
