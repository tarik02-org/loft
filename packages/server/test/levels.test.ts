// @module-tag database
import { TokenId } from "@loft/domain/Auth";
import { levelNamed } from "@loft/domain/Level";
import type { Line } from "@loft/domain/Permission";
import type { LevelId } from "@loft/domain/LevelId";
import { PluginId } from "@loft/domain/Plugin";
import type * as Thread from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Catalog } from "../src/catalog/Catalog.ts";
import type { Party } from "../src/history/Mark.ts";
import { Folders } from "../src/folders/Folders.ts";
import { History } from "../src/history/History.ts";
import { Machines } from "../src/machines/Machines.ts";
import { ThreadEvents } from "../src/threads/ThreadEvents.ts";
import { Threads } from "../src/threads/Threads.ts";
import { arrived, endMachines, folders, bringProvider, template } from "./support/kits/machinery.ts";
import { LoftWithMachines } from "./support/loft/loftWithMachines.ts";
import { askedBy, environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { call, resultOf } from "./support/plain.ts";
import { configure } from "./support/saidSettings.ts";
import { lastPosition, linkTo } from "./support/threads.ts";
import { ofOwn } from "./support/policies.ts";

endMachines();

const ANNA = { service: "quay", place: "harbour", id: "7", name: "Anna Kovalenko" };
const NAME = "Anna Kovalenko (harbour)";
const CHAT = { page: PluginId.make("quay"), row: "quay:harbour" };

const read = (path: string) => call("read", { path });

const update = Effect.fnUntraced(function* (id: Thread.ThreadId, change: Thread.UpdateThread) {
  yield* (yield* Threads).update(id, change);
});
const lastOf = Effect.fnUntraced(function* (id: Thread.ThreadId) {
  return yield* lastPosition(id);
});
/** A level of the person's own: a copy of one that came with Loft, with something said otherwise. */
const levelOf = Effect.fnUntraced(function* (name: string, of: LevelId, ...lines: ReadonlyArray<Line>) {
  const kept = levelNamed([], of).lines.filter(({ thing }) => !lines.some((one) => Equal.equals(one.thing, thing)));
  return yield* (yield* Catalog).createLevel({ name, lines: [...kept, ...lines] });
});

/** What somebody has written in a service, who may have the agent go so far. */
const write = Effect.fnUntraced(function* ({ id, projectId }: Thread.Thread, level: LevelId, text: string) {
  const party: Party = {
    id: TokenId.make("person:anna"),
    name: NAME,
    person: { who: ANNA, limits: [{ level, reach: { _tag: "Projects", projectIds: [projectId] } }], limitsAt: CHAT },
  };
  const threads = yield* Threads;
  const position = yield* lastOf(id);
  yield* threads.enqueue(id, { source: "automation", text, writer: ANNA, ceiling: [party] });
  yield* (yield* AgentRunner).wake(id);
  yield* (yield* ThreadEvents).publish({ _tag: "Wakes" });
  return position;
});
// What levels allow is in `levelsAsked.test.ts` and `holding.test.ts`. Here is what needs a sandbox, what tells of a
// change, and how the word of others comes to a turn and to another thread.
layer(LoftWithMachines, { excludeTestServices: true, timeout: "1 minute" })("an agent that works for others", (it) => {
  /** A thread with a machine, and a repository there with a file that Git has and one that it has not. */
  const workplace = Effect.gen(function* () {
    const of = yield* folders();
    yield* bringProvider(of);
    const { id: zoneId } = yield* zone;
    const { id: templateId } = yield* template(of, [zoneId]);
    const created = yield* thread([], null, zoneId);
    const box = yield* (yield* Machines).create({ templateId, projectId: created.projectId });
    yield* arrived(box.id, "hot");
    const made = yield* say(
      created.id,
      "$ mkdir -p ~/work/port && cd ~/work/port && git init -q && echo six > tide.txt && echo s3cret > .env && ln -s .env link && git add tide.txt link",
    );
    const chosen = yield* say(created.id, call("folder", { do: "main", path: "~/work/port" }));
    if (resultOf(made)?.isError !== false || resultOf(chosen)?.isError !== false) {
      return yield* Effect.die(new Error("The folder of the project was not made"));
    }
    return created;
  });

  it.effect("looks around on Read, and runs commands so that nothing of them stays, and says so", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const at = yield* thread([env]);
      // It is within /tmp, where an agent may not add one.
      yield* (yield* Folders).add(at.projectId, { environmentId: env.id, path: env.cwd }, "person");
      yield* say(at.id, "$ git init -q && echo six > tide.txt && ln -s tide.txt link && git add .");
      yield* update(at.id, { level: "read" });
      const files =
        'const { files, isCut } = await tools.look({ for: "files" }); return [isCut, ...files.toSorted()].join(" ");';
      const listed = resultOf(yield* say(at.id, call("codemode", { code: files })));
      expect(listed).toMatchObject({ isError: false, text: "false link tide.txt" });
      const looked = resultOf(yield* say(at.id, call("look", { for: "text", text: "^six" })));
      expect(looked).toMatchObject({ isError: false, text: "tide.txt:1:six" });
      expect(resultOf(yield* say(at.id, call("write", { path: "tide.txt", content: "eight" })))).toMatchObject({
        isError: true,
        isRefused: true,
        text: expect.stringContaining("(Read only) does not allow this"),
      });

      const ran = resultOf(yield* say(at.id, "$ echo seven > tide.txt && cat tide.txt"));
      expect(ran).toMatchObject({ isError: false, text: expect.stringMatching(/^seven\n\n\(This ran in a sandbox/) });
      const failed = resultOf(yield* say(at.id, "$ false"));
      expect(failed).toMatchObject({ isError: true, text: expect.stringContaining("This ran in a sandbox") });
      expect(failed?.isRefused).toBeUndefined();
      const code = 'return await tools.bash({ command: "echo eight | tee tide.txt" });';
      const inScript = resultOf(yield* say(at.id, call("codemode", { code })));
      expect(JSON.parse(inScript?.text ?? "")).toEqual({
        output: "eight\n",
        exitCode: 0,
        note: expect.stringContaining("This ran in a sandbox"),
      });
      expect(resultOf(yield* say(at.id, read("tide.txt")))?.text).toContain("six");
    }),
  );

  it.effect("goes on with what it has asked, as soon as the person gives its thread another level", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const at = yield* thread([yield* environment(zoneId)]);
      yield* update(at.id, { level: "ask" });
      const position = yield* lastOf(at.id);
      yield* start(at.id, "$ echo freed");
      const [request] = yield* askedBy(at.id);
      expect(request?.ask).toMatchObject({ action: { kind: "command.run" }, asked: { by: [{ name: "Ask first" }] } });
      yield* update(at.id, { level: "full" });
      expect(resultOf(yield* settled(at.id, position))).toMatchObject({ isError: false, text: "freed" });
      expect(yield* (yield* Requests).ofThread(at.id)).toEqual([]);
    }),
  );

  it.effect("asks by the name of who wrote in a service, and its turn says who has a hand in it", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const at = yield* thread([yield* environment(zoneId)]);
      const position = yield* write(at, "colleague", "$ echo hi");
      const request = yield* Effect.fromNullishOr((yield* askedBy(at.id))[0]);
      expect(request).toMatchObject({ programs: [NAME], ask: { action: { kind: "command.run" } } });
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      expect(resultOf(yield* settled(at.id, position))?.text).toContain("hi");
      const history = yield* History;
      const { turns } = yield* history.turns(yield* history.branch(at.id), { size: { turns: 10, items: 100 } });
      expect(turns.at(-1)).toMatchObject({ askedBy: [{ name: NAME, limitsAt: CHAT }], levels: ["colleague"] });
      // The person's own word is free of it again.
      expect(resultOf(yield* say(at.id, "$ echo mine"))?.text).toContain("mine");
    }),
  );

  it.effect("runs commands on Read in a machine too, which it wakes for that, and leaves nothing there", () =>
    Effect.gen(function* () {
      const at = yield* workplace;
      yield* update(at.id, { level: "read" });
      const machines = yield* Machines;
      const box = yield* Effect.fromNullishOr(
        (yield* machines.list).find(({ projectId }) => projectId === at.projectId),
      );
      yield* machines.update(box.environmentId, { wanted: "cold" });
      yield* arrived(box.environmentId, "cold");
      const ran = resultOf(
        yield* say(at.id, call("bash", { command: "echo eight > tide.txt && cat tide.txt", cwd: "~/work/port" })),
      );
      expect(ran).toMatchObject({ isError: false, text: expect.stringMatching(/^eight\n\n\(This ran in a sandbox/) });
      expect(resultOf(yield* say(at.id, read("tide.txt")))?.text).toContain("six");
    }),
  );

  it.effect("names no tool on Read that Read refuses, where there is no folder to look through", () =>
    Effect.gen(function* () {
      const at = yield* thread([yield* environment((yield* zone).id)]);
      yield* update(at.id, { level: "read" });
      const looked = resultOf(yield* say(at.id, call("look", { for: "files" })));
      expect(looked).toMatchObject({ isError: true, text: expect.stringContaining("`read`") });
      expect(looked?.isRefused).toBeUndefined();
      expect(looked?.text).not.toContain("`folder`");
    }),
  );

  it.effect("has another level in the place of one that is removed, wherever that was named", () =>
    Effect.gen(function* () {
      const catalog = yield* Catalog;
      const { id: zoneId } = yield* zone;
      const at = yield* thread([yield* environment(zoneId)]);
      const night = yield* levelOf("Night shift", "work", ofOwn("commands", "never"));
      yield* configure(at.projectId, { settings: { level: night.id } });
      expect(resultOf(yield* say(at.id, "$ echo hi"))?.text).toContain("(Night shift) does not allow this");
      yield* catalog.updateLevel(night.id, { name: "Late shift", lines: [] });
      expect(resultOf(yield* say(at.id, "$ echo hi"))?.isError).toBe(false);
      expect(yield* Effect.flip(catalog.removeLevel(night.id, night.id))).toMatchObject({
        reason: { _tag: "Invalid" },
      });
      yield* catalog.removeLevel(night.id, "read");
      expect(resultOf(yield* say(at.id, "$ echo hi"))?.text).toContain("This ran in a sandbox");
    }),
  );

  it.effect("asks before handing a task to a thread that can run commands the sender cannot", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const from = yield* thread([env]);
      const to = yield* thread([env], from.projectId);
      yield* update(to.id, { level: "full" });
      const { id: level } = yield* levelOf("Talker", "work", ofOwn("commands", "never"));
      yield* update(from.id, { level });
      expect(resultOf(yield* say(from.id, "$ echo hi"))?.text).toContain("(Talker) does not allow this");

      const position = yield* lastOf(to.id);
      const before = yield* lastOf(from.id);
      yield* start(from.id, call("tell_thread", { thread: linkTo(to.id), message: "$ echo hi", wait: false }));
      const request = yield* Effect.fromNullishOr((yield* askedBy(from.id))[0]);
      expect(request.ask).toMatchObject({ action: { kind: "thread.escalate", target: to.id } });
      expect(yield* lastOf(to.id)).toBe(position);
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      expect(resultOf(yield* settled(from.id, before))?.isError).toBe(false);
      expect(resultOf(yield* settled(to.id, position))?.text).toContain("hi");
    }),
  );
});
