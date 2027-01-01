// @module-tag database
import { ask } from "@loft/database/Store";
import { ModelId } from "@loft/domain/Model";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { resultOf, texts } from "./support/plain.ts";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("answers in a new project that has no machine", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const items = yield* say(id, "hello");
      expect(items.map(({ content }) => content._tag)).toEqual(["User", "Assistant"]);
      expect(texts(items)[1]).toContain("hello");
    }),
  );

  it.effect("works in the environment each command names", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const one = yield* environment(zoneId);
      const two = yield* environment(zoneId);
      const { id } = yield* thread([one, two]);
      yield* say(id, `@${one.name} $ echo from-one > ${one.cwd}/note`);
      yield* say(id, `@${two.name} $ echo from-two > ${two.cwd}/note`);
      const commands = yield* (yield* Terminals).commands({ id });
      // Both are this computer, where either would find the files of the other.
      const ran = commands.map(({ environmentId }) => [one.id, two.id].indexOf(environmentId));
      const first = yield* say(id, `@${one.name} $ cat ${one.cwd}/note`);
      const second = yield* say(id, `@${two.name} $ cat ${two.cwd}/note`);
      const unclear = yield* say(id, `$ cat ${one.cwd}/note`);
      expect(ran).toEqual([0, 1]);
      expect(texts(first).join()).toContain("from-one");
      expect(texts(second).join()).toContain("from-two");
      expect(unclear.find(({ content }) => content._tag === "ToolResult")?.content).toMatchObject({ isError: true });
    }),
  );

  it.effect("stops reaching an environment once it is detached", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const { id, projectId } = yield* thread([env]);
      yield* say(id, "$ echo reachable");
      yield* (yield* Projects).equip(projectId, { detach: [env.id] });
      const items = yield* say(id, `@${env.name} $ echo still-here`);
      const result = resultOf(items);
      expect(result).toMatchObject({ isError: true });
      expect(result?.text).toContain("not attached");
    }),
  );

  it.effect("starts a thread as only a chat, and works on a machine attached later", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const created = yield* (yield* Threads).start("user", {
        place: { parentId: null, environmentIds: [], zoneId },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "\n  Fix the login page\nIt breaks on Safari", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(created.id);
      yield* settled(created.id, 0);
      const without = yield* say(created.id, "$ ls /; pwd");
      yield* (yield* Projects).equip(created.projectId, { attach: [env.id] });
      const title = created.title;
      const before = resultOf(without);
      const after = resultOf(yield* say(created.id, `$ cd ${env.cwd} && echo works`));
      expect(title).toBe("Fix the login page");
      // On files of its own, not on the machine the server runs on.
      expect(before).toMatchObject({ isError: false });
      expect(before?.text).toMatch(/^attachments\n[^]*\/workspace$/);
      expect(after).toMatchObject({ isError: false, text: "works" });
    }),
  );

  it.effect("opens a thread beside another one, and opens a settled project again when somebody writes", () =>
    Effect.gen(function* () {
      const projects = yield* Projects;
      const threads = yield* Threads;
      const first = yield* thread();
      const second = yield* threads.start("user", {
        place: { projectId: first.projectId },
        model: ModelId.make("demo/echo"),
        effort: "low",
        message: { text: "beside", attachmentIds: [] },
      });
      const done = yield* projects.update(first.projectId, { settled: true });
      yield* say(first.id, "hello again");
      const same = second.projectId === first.projectId;
      const away = done.settled;
      const back = (yield* projects.get(first.projectId)).settled;
      const threadsKept = (yield* ask((yield* ThreadStore).list)).filter(
        ({ projectId }) => projectId === first.projectId,
      ).length;
      expect({ same, away, back, threadsKept }).toEqual({ same: true, away: true, back: null, threadsKept: 2 });
    }),
  );
});
