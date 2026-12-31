// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import { ModelId } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { expect, layer } from "@effect/vitest";

import { makeProject } from "../src/actions/makeProject.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Machines } from "../src/machines/Machines.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { arrived, bringProvider, endMachines, folders, machine, template } from "./support/kits/machinery.ts";
import type { Folders } from "./support/kits/machinery.ts";
import { quiet, say, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, reportsIn, resultOf, texts } from "./support/plain.ts";
import { EVERYTHING, zoneSays } from "./support/policies.ts";
import { saveZone } from "./support/saidSettings.ts";
import { itemsOf, linkTo } from "./support/threads.ts";

endMachines();

// That an agent of a real server is refused a sandbox, and hears of it: the rules of that are in `machineTurns.test.ts`.

const AWAY = "nimbus hasn't answered since noon";
const QUICK = { eventQuiet: "10 millis", sandboxPace: "50 millis" } as const;

const bringAway = (of: Folders) => bringProvider(of, (provider) => ({ ...provider, away: AWAY }));
const workplace = Effect.fnUntraced(function* (of: Folders) {
  const { id: zoneId } = yield* zone;
  yield* zoneSays(zoneId, ...EVERYTHING);
  const { id: templateId, name } = yield* template(of, [zoneId]);
  const { id, projectId } = yield* thread([], null, zoneId);
  const box = yield* (yield* Machines).create({ templateId, projectId });
  yield* arrived(box.id, "hot");
  return { zoneId, templateId, templateName: name, id, box };
});
/** What a thread was told of sandboxes. */
const toldTo = (id: ThreadId) =>
  Effect.map(
    Effect.flatMap(Threads, ({ itemsAfter }) => itemsAfter(id, 0)),
    (items) =>
      items.flatMap(({ content }) =>
        content._tag === "Wake" ? content.happenings.filter(({ _tag }) => _tag === "Sandbox") : [],
      ),
  );
const waitsOf = (id: ThreadId) => Effect.flatMap(Waiting, ({ of }) => of(id));
/** A command, as most try it: from a script, which only says what came of it. */
const TRY = call("codemode", {
  code: 'try { await tools.bash({ command: "echo hi" }) } catch (error) { return error.message }',
});

layer(LoftThatStops(QUICK), { excludeTestServices: true, timeout: "2 minutes" })(
  "an agent that is refused a sandbox",
  (it) => {
    // The first one: machines that the others leave awake would count.
    it.effect("waits for its turn where too many are awake, and is told once one sleeps", () =>
      onServer(
        Effect.gen(function* () {
          const of = yield* folders();
          yield* bringProvider(of);
          const { zoneId, templateName, box } = yield* workplace(of);
          yield* saveZone(zoneId, { name: `one ${zoneId}`, settings: { machines: { atOnce: 1 } } });
          const { id } = yield* thread([], null, zoneId);
          const create = Effect.map(
            say(id, call("create_environment", { template: templateName, reason: "Tests" })),
            (items) => resultOf(items.slice(-4)),
          );
          const refused = yield* create;
          expect(refused?.text).toContain("the limit is 1");
          expect(refused?.text).toContain("You are told here");
          expect(yield* waitsOf(id)).toMatchObject([{ _tag: "Sandbox", name: "a new sandbox" }]);
          yield* (yield* Machines).update(box.id, { wanted: "cold" });
          yield* toldTo(id).pipe(waitUntil("the agent to be told", (told) => told.length > 0));
          yield* quiet(id, 0);
          expect(yield* create).toMatchObject({ isError: false, text: expect.stringContaining("is ready") });
          expect(yield* toldTo(id)).toMatchObject([{ environment: null }]);
          expect(yield* machine(box.id)).toMatchObject({ state: "cold" });
        }),
      ),
    );

    it.effect("is told why, and once that its server is back, over a restart too", () =>
      Effect.gen(function* () {
        const of = yield* folders();
        const { id, box } = yield* onServer(
          Effect.gen(function* () {
            const here = yield* bringProvider(of);
            const all = yield* workplace(of);
            yield* bringAway(of);
            yield* Scope.close(here, Exit.void);
            const result = resultOf(yield* say(all.id, TRY));
            expect(result).toMatchObject({ text: expect.stringContaining(AWAY) });
            expect(result?.text).toContain("You are told here");
            expect(yield* waitsOf(all.id)).toMatchObject([{ _tag: "Sandbox", name: all.box.name }]);
            return all;
          }),
        );
        yield* restart();
        yield* onServer(
          Effect.gen(function* () {
            yield* bringAway(of);
            expect(yield* waitsOf(id)).toMatchObject([{ _tag: "Sandbox" }]);
            yield* bringProvider(of);
            yield* toldTo(id).pipe(waitUntil("the agent to be told", (told) => told.length > 0));
            yield* quiet(id, 0);
            expect(yield* waitsOf(id)).toEqual([]);
            const again = yield* say(id, call("bash", { command: "echo hi" }));
            expect(resultOf(again.slice(-4))).toMatchObject({ isError: false, text: "hi" });
            expect(yield* toldTo(id)).toMatchObject([{ environment: box.name }]);
          }),
        );
      }),
    );

    it.effect("still waits for it once another agent writes to it, and is asked nothing before it can have it", () =>
      Effect.gen(function* () {
        const of = yield* folders();
        const { asker, id } = yield* onServer(
          Effect.gen(function* () {
            const here = yield* bringProvider(of);
            const all = yield* workplace(of);
            yield* bringAway(of);
            yield* Scope.close(here, Exit.void);
            const task = `${TRY}\nthen = I wait for it`;
            yield* say(all.id, call("start_thread", { title: "Part", task }));
            const [found] = yield* (yield* Threads).startedBy(all.id);
            const { id: part } = yield* Effect.fromNullishOr(found);
            yield* quiet(part, 0);
            yield* say(all.id, call("tell_thread", { thread: linkTo(part), message: "= Still waiting" }));
            yield* itemsOf(part).pipe(
              waitUntil("its answer to the second message", (items) => texts(items).includes("Still waiting")),
            );
            yield* quiet(part, 0);
            return { asker: all.id, id: part };
          }),
        );
        yield* restart();
        yield* onServer(
          Effect.gen(function* () {
            yield* bringAway(of);
            yield* bringProvider(of);
            const reports = reportsIn(yield* quiet(asker, 1));
            expect(reports).toMatchObject([{ threadId: id, text: expect.stringContaining("This woke me") }]);
          }),
        );
      }),
    );

    it.effect("is told too where its thread was made a project meanwhile, and goes on there", () =>
      onServer(
        Effect.gen(function* () {
          const of = yield* folders();
          const here = yield* bringProvider(of);
          const { id, box } = yield* workplace(of);
          const threads = yield* Threads;
          const { projectId } = yield* threads.get(id);
          yield* threads.start({
            place: { projectId },
            model: ModelId.make("demo/echo"),
            effort: null,
            message: { text: "beside", attachmentIds: [] },
          });
          yield* bringAway(of);
          yield* Scope.close(here, Exit.void);
          yield* say(id, call("bash", { command: "echo hi" }));
          const { id: to } = yield* makeProject(id);
          expect(yield* waitsOf(id)).toMatchObject([{ _tag: "Sandbox", name: box.name }]);
          yield* bringProvider(of);
          yield* toldTo(id).pipe(waitUntil("the agent to be told", (told) => told.length > 0));
          yield* quiet(id, 0);
          const again = yield* say(id, call("bash", { command: "echo hi" }));
          expect(resultOf(again.slice(-4))).toMatchObject({ isError: false, text: "hi" });
          expect((yield* threads.get(id)).projectId).toBe(to);
        }),
      ),
    );

    it.effect("does not wait any more once a person has stopped it", () =>
      onServer(
        Effect.gen(function* () {
          const of = yield* folders();
          const here = yield* bringProvider(of);
          const { id } = yield* workplace(of);
          yield* bringAway(of);
          yield* Scope.close(here, Exit.void);
          yield* say(id, call("bash", { command: "echo hi" }));
          expect(yield* waitsOf(id)).toMatchObject([{ _tag: "Sandbox" }]);
          yield* (yield* AgentRunner).stop(id);
          expect(yield* waitsOf(id)).toEqual([]);
        }),
      ),
    );
  },
);
