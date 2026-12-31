// @module-tag database
import type { Line } from "@loft/domain/Permission";
import * as Layer from "effect/Layer";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { describeMade } from "../src/agent/createEnvironmentTool.ts";
import { Machines } from "../src/machines/Machines.ts";
import { Projects } from "../src/projects/Projects.ts";
import { askedBy, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import {
  endMachines,
  arrived,
  bringProvider,
  folders,
  made,
  MISSING_IMAGE,
  template,
} from "./support/kits/machinery.ts";
import { saveSettings } from "./support/saidSettings.ts";
import { projectIn } from "./support/threads.ts";
import { EVERYTHING, ofOwn, zoneSays } from "./support/policies.ts";

endMachines();

/** A chat in a zone of its own, which has a template. */
const chat = Effect.fnUntraced(function* (lines: ReadonlyArray<Line> = [], image = "debian") {
  const of = yield* folders();
  yield* bringProvider(of);
  const { id: zoneId } = yield* zone;
  yield* zoneSays(zoneId, ...lines);
  const box = yield* template(of, [zoneId], { image });
  const project = yield* projectIn(zoneId, { name: "p" });
  return { of, box, started: yield* thread([], project.id) };
});

const create = (name: string) => call("create_environment", { template: name, reason: "To run the tests" });

const asked = Effect.fnUntraced(function* (id: ThreadId) {
  const [request] = yield* askedBy(id);
  return request ?? (yield* Effect.die(new Error("Nothing was asked")));
});

layer(
  LoftThatStops().pipe(
    Layer.tap((loft) => Effect.provideContext(onServer(saveSettings({ machines: { atOnce: 100 } })), loft)),
  ),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect(
    "asks where a policy has all equipment asked for, and makes one then, also when the server restarts in between",
    () =>
      Effect.gen(function* () {
        const { of, box, started, request } = yield* onServer(
          Effect.gen(function* () {
            const all = yield* chat([ofOwn("bring", "ask")]);
            yield* start(all.started.id, create(all.box.name));
            return { ...all, request: yield* asked(all.started.id) };
          }),
        );
        expect(request.ask).toMatchObject({
          _tag: "Approval",
          action: { kind: "environment.create", target: box.name, detail: expect.stringContaining("To run the tests") },
        });
        expect(yield* onServer(made(of))).toEqual([]);
        yield* restart();
        const { result, there, used } = yield* onServer(
          Effect.gen(function* () {
            yield* bringProvider(of);
            yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
            const items = yield* settled(started.id, 0);
            return {
              result: resultOf(items) ?? resultOf(yield* settled(started.id, items.at(-1)?.position ?? 0)),
              there: yield* made(of),
              used: resultOf(yield* say(started.id, call("bash", { command: "ls -d ~/work" }))),
            };
          }),
        );
        expect(result).toMatchObject({ isError: false, text: expect.stringContaining(`${box.name}-`) });
        expect(there).toHaveLength(1);
        expect(used).toMatchObject({ isError: false });
      }),
  );

  it.effect("uses the only template on offer without a name or a configured default", () =>
    onServer(
      Effect.gen(function* () {
        const { of, box, started } = yield* chat();
        const createOnly = call("create_environment", { reason: "To run the tests" });
        const result = resultOf(yield* say(started.id, createOnly));

        expect(result).toMatchObject({ isError: false, text: expect.stringContaining(`${box.name}-`) });
        expect(yield* (yield* Requests).ofThread(started.id)).toEqual([]);
        expect(yield* made(of)).toHaveLength(1);
      }),
    ),
  );

  it.effect("offers only templates whose rules and zone allow it", () =>
    onServer(
      Effect.gen(function* () {
        const { box, started, of } = yield* chat();
        const elsewhere = yield* template(of, [(yield* zone).id]);
        const denied = yield* chat([ofOwn("bring", "never")]);
        const told = Effect.fnUntraced(function* (id: typeof started.projectId) {
          return yield* describeMade(id, yield* (yield* Projects).equipped(id));
        });
        const seen = {
          names: [box.name, elsewhere.name],
          told: yield* told(started.projectId),
          toDenied: yield* told(denied.started.projectId),
          refusal: resultOf(yield* say(started.id, create(elsewhere.name))),
        };
        expect(seen.told).toContain(`${seen.names[0]} (debian, 1 CPU, 512 MB)`);
        expect(seen.told).toContain(`Where you name none, it is ${box.name}.`);
        expect(seen.told).not.toContain(seen.names[1]);
        expect(seen.toDenied).toBe("");
        expect(seen.refusal).toMatchObject({ isError: true, text: expect.stringContaining("There is no template") });
      }),
    ),
  );

  it.effect("tells the agent which environments are temporary, and not of one that is kept for good", () =>
    onServer(
      Effect.gen(function* () {
        const { box, started } = yield* chat();
        const machines = yield* Machines;
        const { id, name: called } = yield* machines.create({ templateId: box.id, projectId: started.projectId });
        const told = Effect.gen(function* () {
          return yield* describeMade(started.projectId, yield* (yield* Projects).equipped(started.projectId));
        });
        const before = yield* told;
        yield* machines.update(id, { kept: true });
        const name = called;
        const after = yield* told;
        expect(before).toContain(`Temporary, and deleted when nobody needs them any more: ${name}.`);
        expect(after).toContain(`${name} (keeps \`~/work\`)`);
        expect(after).not.toContain("deleted");
      }),
    ),
  );

  it.effect("tells the agent how far a template and what was made of it may grow without asking", () =>
    onServer(
      Effect.gen(function* () {
        const { of } = yield* chat();
        const { id: zoneId } = yield* zone;
        const { id: projectId } = yield* projectIn(zoneId);
        const box = yield* template(of, [zoneId], { growsTo: { cpus: 4, memoryMb: 8192 } });
        const { name } = yield* (yield* Machines).create({ templateId: box.id, projectId });
        const told = yield* describeMade(projectId, yield* (yield* Projects).equipped(projectId));
        const growth = "up to 4 CPU and 8 GB of memory without asking";
        expect(told).toContain(`${name} (keeps \`~/work\`; ${growth})`);
        expect(told).toContain(`${box.name} (debian, 1 CPU, 512 MB, ${growth})`);
      }),
    ),
  );

  it.effect("tells the agent why a machine was not made, and leaves none behind", () =>
    onServer(
      Effect.gen(function* () {
        const { box, started } = yield* chat(EVERYTHING, MISSING_IMAGE);
        const items = yield* say(started.id, create(box.name));
        const { environments: left } = yield* (yield* Projects)
          .equipped(started.projectId, "any")
          .pipe(waitUntil("the thread to have no environments", ({ environments }) => environments.length === 0));
        const result = resultOf(items);
        expect(result).toMatchObject({
          isError: true,
          text: "The environment was not made: There is no image missing",
        });
        expect(left).toEqual([]);
      }),
    ),
  );

  it.effect("tells the agent that a machine it knew is deleted", () =>
    onServer(
      Effect.gen(function* () {
        const { box, started } = yield* chat();
        const machines = yield* Machines;
        const { id, name: called } = yield* machines.create({ templateId: box.id, projectId: started.projectId });
        yield* arrived(id, "hot");
        yield* machines.remove(id);
        yield* arrived(id, "deleted");
        const name = called;
        const result = resultOf(yield* say(started.id, call("bash", { at: called, command: "ls" })));
        expect(result).toMatchObject({ isError: true, text: expect.stringContaining(`"${name}" was deleted`) });
      }),
    ),
  );
});
