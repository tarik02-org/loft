// @module-tag database
import { PluginId } from "@loft/domain/Plugin";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Clock from "effect/Clock";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import { Checkouts } from "@loft/plugin/server/Checkouts";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Machines } from "../src/machines/Machines.ts";
import { PluginRegistry } from "../src/registry/PluginRegistry.ts";
import { Threads } from "../src/threads/Threads.ts";
import { thread, zone } from "./support/loft/acting.ts";
import { add } from "./support/kits/checkouts.ts";
import {
  arrived,
  awake,
  bringProvider,
  endMachines,
  folders,
  inside,
  later,
  machine,
  template,
  using,
} from "./support/kits/machinery.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { configure, saveSettings } from "./support/saidSettings.ts";

endMachines();

const app = lettingOut([], Checkouts);
const Loft = LoftTest({ plugins: [codingPlugin, app.plugin] }).pipe(
  Layer.tap((loft) => Effect.provideContext(saveSettings({ machines: { atOnce: 100 } }), loft)),
);
const COMMIT = "git -c user.name=a -c user.email=a@b.example -c commit.gpgsign=false commit -q --allow-empty -m first";

const PUSHED = "git update-ref refs/remotes/origin/main HEAD";

const finished = Effect.fnUntraced(function* (hours: number, extra: string) {
  const of = yield* folders();
  yield* bringProvider(of);
  const { id: zoneId } = yield* zone;
  const { id: templateId } = yield* template(of, [zoneId]);
  const { id, projectId } = yield* thread([], null, zoneId);
  yield* configure(projectId, { settings: { settleDoneAfterHours: hours } });
  const box = yield* (yield* Machines).create({ templateId, projectId });
  yield* arrived(box.id, "hot");
  const run = (command: string) => inside(of, box, `cd app && ${command}`);
  const path = yield* inside(
    of,
    box,
    `git init -q app && cd app && git remote add origin x && ${COMMIT} && ${extra} && pwd -P`,
  );
  yield* add(projectId, box, path);
  const outcomes = (yield* PluginRegistry).outcomes;
  const at = yield* Clock.currentTimeMillis;
  yield* outcomes.register(PluginId.make("forge"), {
    all: Effect.succeed([{ _tag: "Done", projectId, at, because: "#1 merged" }]),
  });
  const reasons = Effect.map(outcomes.all, (all) =>
    all.filter((one) => one.projectId === projectId).map((one) => one.because),
  );
  const read = (yield* Threads).update(id, { unread: false });
  return { box, projectId, run, reasons, read, at };
});

// With a whole Loft, as what the folders of projects say has to come together with what is known of machines.
layer(Loft, { excludeTestServices: true, timeout: "1 minute" })("a project with a sandbox", (it) => {
  it.effect("waits for sleep when no work was reported done", () =>
    Effect.gen(function* () {
      const of = yield* folders();
      yield* bringProvider(of);
      const { box, projectId } = yield* awake(of);
      const path = yield* inside(
        of,
        box,
        `git init -q app && cd app && git remote add origin x && ${COMMIT} && pwd -P`,
      );
      const commit = yield* inside(of, box, "cd app && git rev-parse HEAD");
      yield* add(projectId, box, path);
      const known = Effect.gen(function* () {
        const { inSandboxes } = yield* app.services;
        const outcomes = yield* (yield* PluginRegistry).outcomes.all;
        return {
          checkouts: (yield* inSandboxes).filter((one) => one.projectId === projectId),
          outcomes: outcomes.filter((one) => one.projectId === projectId).map(({ because }) => because),
        };
      });
      const checkout = { projectId, path, environment: box.name };
      expect(yield* known).toEqual({
        checkouts: [{ ...checkout, left: undefined }],
        outcomes: ["sandbox not checked yet"],
      });
      yield* later("16 minutes");
      yield* arrived(box.id, "cold");
      expect(yield* known).toEqual({
        checkouts: [
          { ...checkout, left: { path, hasChanges: false, commits: [commit], place: { path, folders: [] } } },
        ],
        outcomes: ["commits not pushed"],
      });
    }),
  );
  it.effect("checks before a five-minute wait ends, then sleeps when the wait is set to zero", () =>
    Effect.gen(function* () {
      const { box, projectId, read, reasons, at } = yield* finished(5 / 60, PUSHED);
      expect(yield* reasons).toContain("sandbox not checked yet");
      yield* read;
      yield* reasons.pipe(waitUntil("a clean checkout while awake", (all) => all.length === 1));
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot" });
      yield* configure(projectId, { settings: { settleDoneAfterHours: 0 } });
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
      const machines = yield* Machines;
      yield* machines.update(box.id, { wanted: "hot" });
      yield* arrived(box.id, "hot");
      yield* machines.restOnSettle([projectId], new Map([[projectId, at]]));
      expect(yield* machine(box.id)).toMatchObject({ wanted: "hot" });
    }),
  );

  it.effect("keeps local work, checks again after activity and sleeps at once after a push", () =>
    Effect.gen(function* () {
      const { box, read, reasons, run } = yield* finished(0, "touch local");
      yield* read;
      yield* reasons.pipe(waitUntil("uncommitted changes", (all) => all.includes("changes not committed")));
      yield* using(box, run("rm local"));
      yield* reasons.pipe(waitUntil("unpushed commit", (all) => all.includes("commits not pushed")));
      expect(yield* machine(box.id)).toMatchObject({ state: "hot", wanted: "hot" });
      yield* using(box, run(PUSHED));
      expect(yield* arrived(box.id, "cold")).toMatchObject({ state: "cold" });
      expect(yield* reasons).toEqual(["#1 merged"]);
    }),
  );
});
