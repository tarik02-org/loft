// @module-tag database
import type { Line } from "@loft/domain/Permission";
import { stays, waitForSome } from "@loft/domain/testing/waiting";
import type { Settings } from "@loft/domain/Settings";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { Projects } from "../src/projects/Projects.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedBy, environment, quiet, say, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, linesIn, make, reportsIn, resultOf, untilMade, utf8 } from "./support/plain.ts";
import { projectIn } from "./support/threads.ts";
import { ofOwn, projectSays } from "./support/policies.ts";

const FREE = ofOwn("projects", "allow");
const within = Effect.fnUntraced(function* (settings: Settings, ...lines: ReadonlyArray<Line>) {
  const { id: zoneId } = yield* zone;
  const env = yield* environment(zoneId);
  const parent = yield* projectIn(zoneId, { name: "Meridian", settings });
  yield* projectSays(parent.id, ...lines);
  return { env, parent, asker: yield* thread([env], parent.id) };
});
const startedBy = (id: ThreadId) => Effect.flatMap(Threads, ({ startedBy: of }) => of(id));

// What is asked, handed over and refused is in `startingProjects.test.ts`. Here agents work, and hear of each other.
layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "starts a project inside with files and a machine once the person agreed, and hears of its outcome once",
    () =>
      Effect.gen(function* () {
        const { env, asker } = yield* within({ instructions: "Be brief." });
        const files = yield* WorkspaceFiles;
        yield* files.makeFolder(asker.projectId, "/workspace/kit", { parents: true });
        yield* files.write(asker.projectId, "/workspace/kit/run.sh", utf8("echo hi"), { mode: 0o755 });
        const input = { name: "Fix login", task: "Answer with done", files: ["kit"], environments: [env.name] };
        yield* start(asker.id, call("start_project", input));
        const requests = yield* Requests;
        const asked = yield* Effect.fromNullishOr((yield* askedBy(asker.id))[0]);
        const before = (yield* startedBy(asker.id)).length;
        yield* requests.answer(asked.id, { _tag: "Approved" });
        const items = yield* quiet(asker.id, 1);
        const [started] = yield* startedBy(asker.id);
        const child = yield* (yield* Projects).get(started?.projectId ?? asker.projectId);
        const kept = yield* files.stat(child.id, "/workspace/kit/run.sh");
        if (started !== undefined) {
          // What a person asks there is between them and that agent.
          yield* say(started.id, "and more");
        }
        const { settings } = yield* (yield* Projects).equipped(child.id);
        const seen = {
          env,
          asker,
          asked: asked.ask,
          before,
          started,
          child,
          mode: kept.mode,
          said: settings.instructions.map(({ value }) => value),
          reports: reportsIn(items),
          later: reportsIn(yield* (yield* Threads).itemsAfter(asker.id, 0)).length,
        };
        expect(seen.asked).toMatchObject({ action: { kind: "project.start", target: "test" } });
        expect(JSON.stringify(seen.asked)).toMatch(/Fix login.*kit.*Answer with done/);
        expect(seen.before).toBe(0);
        expect(seen.child).toMatchObject({
          parentId: seen.asker.projectId,
          name: "Fix login",
          isNamed: true,
          environmentIds: [seen.env.id],
        });
        expect(seen.mode & 0o777).toBe(0o755);
        expect(seen.said).toEqual(["Be brief."]);
        expect(seen.reports).toMatchObject([{ project: seen.child.id, title: "Fix login", state: "done" }]);
        expect(seen.later).toBe(1);
      }),
  );

  it.effect("tells nothing where nobody waits, and lets one that was started so start none itself", () =>
    Effect.gen(function* () {
      const { asker } = yield* within({}, FREE);
      yield* say(asker.id, call("start_project", { name: "Alone", task: "hello", wait: false }));
      const child = yield* waitForSome("the project that was started, at rest")(
        Effect.map(startedBy(asker.id), ([one]) => (one !== undefined && one.state !== "running" ? one : undefined)),
      );
      const nested = resultOf(yield* say(child.id, call("start_project", { name: "Deeper", task: "hello" })));
      const reports = yield* (yield* Threads).itemsAfter(asker.id, 0).pipe(
        Effect.map((items) => reportsIn(items).length),
        stays((count) => count === 0),
      );
      const seen = { nested, reports, deeper: (yield* startedBy(child.id)).length };
      expect(seen.reports).toBe(0);
      expect(seen.deeper).toBe(0);
      expect(seen.nested?.isError).not.toBe(false);
    }),
  );

  it.effect("goes on with one when the one who asked for it is stopped", () =>
    Effect.gen(function* () {
      const { env, asker } = yield* within({}, FREE);
      const task = `$ echo on >> ${env.cwd}/log; ${untilMade(`${env.cwd}/go`)}`;
      yield* say(asker.id, call("start_project", { name: "Goes on", task, environments: [env.name], wait: false }));
      yield* linesIn(`${env.cwd}/log`, 1);
      yield* (yield* AgentRunner).stop(asker.id);
      const states = (yield* startedBy(asker.id)).map(({ state }) => state);
      yield* make(`${env.cwd}/go`);
      expect(states).toEqual(["running"]);
    }),
  );
});
