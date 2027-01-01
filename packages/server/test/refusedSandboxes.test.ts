// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import { ModelId } from "@loft/domain/Model";
import type { ThreadId } from "@loft/domain/Thread";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import { expect, layer } from "@effect/vitest";

import { makeProject } from "../src/actions/makeProject.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Machines } from "../src/machines/Machines.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { arrived, bringProvider, endMachines, folders, made, template } from "./support/kits/machinery.ts";
import type { Folders } from "./support/kits/machinery.ts";
import { quiet, removeProject, say, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, reportsIn, resultOf, texts } from "./support/plain.ts";
import { EVERYTHING, zoneSays } from "./support/policies.ts";
import { saveZone } from "./support/saidSettings.ts";
import { itemsOf, linkTo, startedBy } from "./support/threads.ts";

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
  Effect.map(itemsOf(id), (items) =>
    items.flatMap(({ content }) =>
      content._tag === "Wake" ? content.happenings.filter(({ _tag }) => _tag === "Sandbox") : [],
    ),
  );
const waitsOf = (id: ThreadId) => Effect.flatMap(Waiting, ({ of }) => of(id));
/** A command, as most try it: from a script, which only says what came of it. */
const TRY = call("codemode", {
  code: 'try { await tools.bash({ command: "echo hi" }) } catch (error) { return error.message }',
});

const outcomes = (id: ThreadId) =>
  Effect.map(itemsOf(id), (items) => items.flatMap(({ content }) => (content._tag === "Outcome" ? [content] : [])));

const queued = Effect.fnUntraced(function* (
  { zoneId, templateName }: Pick<Effect.Success<ReturnType<typeof workplace>>, "zoneId" | "templateName">,
  script = false,
) {
  const { id, projectId } = yield* thread([], null, zoneId);
  const input = { template: templateName, reason: "Tests" };
  const result = resultOf(
    yield* say(
      id,
      script
        ? call("codemode", { code: `return await tools.create_environment(${JSON.stringify(input)})` })
        : call("create_environment", input),
    ),
  );
  expect(result).toMatchObject({ isError: false, text: expect.stringContaining("call-1") });
  return { id, projectId };
});

const sandboxOf = Effect.fnUntraced(function* ({
  projectId,
}: Pick<Effect.Success<ReturnType<typeof queued>>, "projectId">) {
  const all = yield* (yield* Machines).list;
  return (yield* Effect.fromNullishOr(all.find((one) => one.projectId === projectId))).environmentId;
});

const full = Effect.fnUntraced(function* (of: Folders) {
  yield* bringProvider(of);
  const here = yield* workplace(of);
  yield* saveZone(here.zoneId, { name: `one ${here.zoneId}`, settings: { machines: { atOnce: 1 } } });
  return here;
});

const done = (id: ThreadId) => outcomes(id).pipe(waitUntil("the sandbox outcome", (all) => all.length > 0));

layer(LoftThatStops(QUICK), { excludeTestServices: true, timeout: "2 minutes" })("queued sandbox creation", (it) => {
  it.effect("keeps FIFO over a restart, gives each slot to just one call and sends no retry message", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      const { box, first, second } = yield* onServer(
        Effect.gen(function* () {
          const here = yield* full(of);
          return { box: here.box, first: yield* queued(here), second: yield* queued(here, true) };
        }),
      );
      yield* restart(QUICK);
      yield* onServer(
        Effect.gen(function* () {
          yield* bringProvider(of);
          const machines = yield* Machines;
          yield* machines.update(box.id, { wanted: "cold" });
          expect(yield* done(first.id)).toMatchObject([
            { call: "call-1", state: "done", text: expect.stringContaining("environment") },
          ]);
          expect(yield* outcomes(second.id)).toEqual([]);
          yield* machines.update(yield* sandboxOf(first), { wanted: "cold" });
          expect(yield* done(second.id)).toMatchObject([
            { call: "call-1", state: "done", text: expect.stringContaining("environment") },
          ]);
          expect(yield* toldTo(first.id)).toEqual([]);
          expect(yield* toldTo(second.id)).toEqual([]);
          expect(yield* made(of)).toHaveLength(3);
          yield* machines.update(yield* sandboxOf(second), { wanted: "cold" });
        }),
      );
    }),
  );

  it.effect("deletes a sandbox when its call stops while the provider is making it", () =>
    onServer(
      Effect.gen(function* () {
        const of = yield* folders();
        const here = yield* full(of);
        const first = yield* queued(here);
        const next = yield* queued(here);
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        yield* bringProvider(of, (provider) => ({
          ...provider,
          create: (input) =>
            Effect.gen(function* () {
              yield* Deferred.succeed(started, undefined);
              yield* Deferred.await(release);
              return yield* provider.create(input);
            }),
        }));

        const machines = yield* Machines;
        yield* machines.update(here.box.id, { wanted: "cold" });
        yield* Deferred.await(started);
        const creating = yield* sandboxOf(first);
        const stop = resultOf(yield* say(first.id, call("left_call", { call: "call-1", do: "stop" })));
        yield* Deferred.succeed(release, undefined);

        expect(stop?.text).toContain("is stopped");
        yield* arrived(creating, "deleted");
        expect(yield* done(next.id)).toMatchObject([{ state: "done" }]);
        expect(yield* outcomes(first.id)).toEqual([]);
        expect(yield* made(of)).toHaveLength(2);
        yield* machines.update(yield* sandboxOf(next), { wanted: "cold" });
      }),
    ),
  );

  it.effect("skips calls stopped by their agent, a thread stop, deletion or settlement", () =>
    onServer(
      Effect.gen(function* () {
        const of = yield* folders();
        const here = yield* full(of);
        const agent = yield* queued(here);
        const person = yield* queued(here);
        const settled = yield* queued(here, true);
        const deleted = yield* queued(here);
        const next = yield* queued(here);
        expect(resultOf(yield* say(agent.id, call("left_call", { call: "call-1", do: "stop" })))?.text).toContain(
          "is stopped",
        );
        yield* (yield* AgentRunner).stop(person.id);
        yield* removeProject(deleted.projectId);
        const threads = yield* Threads;
        yield* threads.update(settled.id, { settled: true });
        yield* threads
          .get(settled.id)
          .pipe(waitUntil("settlement to stop the script", (t) => t.leftCalls === undefined));
        yield* (yield* Machines).update(here.box.id, { wanted: "cold" });
        expect(yield* done(next.id)).toMatchObject([{ state: "done" }]);

        for (const { id } of [agent, person, settled]) {
          expect(yield* outcomes(id)).toEqual([]);
          expect(yield* toldTo(id)).toEqual([]);
        }
        expect(yield* made(of)).toHaveLength(2);
      }),
    ),
  );
});

layer(LoftThatStops(QUICK), { excludeTestServices: true, timeout: "2 minutes" })(
  "an agent that is refused a sandbox",
  (it) => {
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
            const [found] = yield* startedBy(all.id);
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
          yield* threads.start("user", {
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
