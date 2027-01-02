import * as NodeServices from "@effect/platform-node/NodeServices";
import { CallId } from "@loft/domain/CallId";
import { waitUntil } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { expect, layer } from "@effect/vitest";

import { DataDirectory } from "../site/DataDirectory.ts";
import { Threads } from "../threads/Threads.ts";
import type { NewMessage } from "../threads/Threads.ts";
import { OwnBuildsLive } from "./OwnBuildsLive.ts";
import { OwnApp } from "./OwnApp.ts";
import { OwnBuilds } from "./OwnBuilds.ts";
import { Successor } from "./Successor.ts";
import { makeSuccessor } from "./SuccessorLive.ts";

const PLACE = { threadId: ThreadId.make("one"), callId: CallId.make("call") };
const ABOUT = {
  version: "0.1.0",
  built: "2026-12-27T10:00:00.000Z",
  branch: "harbour/lights",
  commit: "c0ffee1",
  migrations: ["0001_Tables"],
};

/** The data folder of a Loft, whose servers start one after another. */
const machine = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dataDir = yield* fs.makeTempDirectoryScoped();
  const versions = `${dataDir}/versions`;
  const started: Array<string> = [];
  const told: Array<NewMessage> = [];
  return {
    started,
    told,
    /** The builds as a server of this version has them. */
    on: (version: string, published?: string) =>
      Effect.map(
        Layer.build(
          OwnBuildsLive.pipe(
            Layer.provideMerge(
              Layer.effect(
                Successor,
                makeSuccessor({ isLaunched: true, isClustered: false, own: undefined }, (name) =>
                  Effect.sync(() => void started.push(name)),
                ),
              ),
            ),
            Layer.provide([
              Layer.succeed(DataDirectory, { path: dataDir }),
              Layer.mock(OwnApp, {
                root: () => undefined,
                name: () => undefined,
                running: Effect.succeed(null),
                of: () => Effect.undefined,
                take: () => Effect.undefined,
              }),
              Layer.mock(Threads, {
                enqueue: (_id, message) =>
                  Effect.sync(() => {
                    told.push(message);
                    return true;
                  }),
              }),
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                  LOFT_VERSION: version,
                  ...(published === undefined ? {} : { LOFT_PUBLISHED: published }),
                }),
              ),
            ]),
          ),
        ),
        (services) => Context.get(services, OwnBuilds),
      ),
    /** What a build is unpacked to, `within` a folder of the archive. */
    bundle:
      (within = "", about: object = ABOUT) =>
      (into: string) =>
        Effect.gen(function* () {
          yield* fs.makeDirectory(`${into}/${within}/server`, { recursive: true });
          yield* fs.writeFileString(`${into}/${within}/about.json`, JSON.stringify(about));
          yield* fs.writeFileString(`${into}/${within}/server/server.mjs`, "");
        }).pipe(Effect.orDie),
    fail: (version: string) =>
      fs.writeFileString(
        `${versions}/failed.json`,
        JSON.stringify({ version, why: "It ended with code 1", log: "no such pier" }),
      ),
    files: Effect.map(fs.readDirectory(versions), (all) => all.toSorted()),
  };
});

const untilStarted = (started: ReadonlyArray<string>, name: string) =>
  Effect.sync(() => started.at(-1)).pipe(waitUntil(`the start of ${name}`, (last) => last === name));

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("gives each build a name of its own, by what it was made of", () =>
    Effect.gen(function* () {
      const { on, bundle, files } = yield* machine;
      const builds = yield* on("0.1.0");
      const first = yield* builds.bring(PLACE, "Lights", bundle());
      const again = { ...PLACE, callId: CallId.make("again") };
      const second = yield* builds.bring(again, "Lights", bundle("loft"));
      expect(yield* files).toEqual(["0.1.0+harbour-lights.c0ffee1", "0.1.0+harbour-lights.c0ffee1.2"]);
      expect([first.name, second.name]).toEqual(yield* files);
      expect(yield* builds.of(again)).toEqual(second);
      // A build that was made while another one ran is called by its own source alone.
      const third = yield* builds.bring(PLACE, "", bundle("", { ...ABOUT, version: "0.1.0+x.1", branch: null }));
      expect(third.name).toBe("0.1.0+c0ffee1");
      yield* builds.remove(first);
      yield* builds.remove(third);
      expect(yield* builds.of(PLACE)).toBeUndefined();
    }),
  );

  it.effect("keeps nothing of what is no build of loft", () =>
    Effect.gen(function* () {
      const { on, bundle, files } = yield* machine;
      const builds = yield* on("0.1.0");
      const refused = yield* Effect.flip(builds.bring(PLACE, "", bundle("a/b")));
      expect(refused.message).toContain("pnpm bundle");
      expect(yield* files).toEqual([]);
    }),
  );

  it.effect("tells whoever waits that it runs on the next server, and there whose it is", () =>
    Effect.gen(function* () {
      const { on, bundle, started, told, fail } = yield* machine;
      const before = yield* on("0.1.0");
      const build = yield* before.bring(PLACE, "Lights", bundle());
      const waiting = yield* Effect.forkChild(before.run(build), { startImmediately: true });
      yield* untilStarted(started, build.name);
      expect(yield* before.running).toBeNull();
      yield* Fiber.interrupt(waiting);

      const next = yield* on(build.name, "0.1.0");
      const there = yield* Effect.fromNullishOr(yield* next.of(PLACE));
      expect(yield* next.wasRun(there)).toBe(true);
      expect(yield* next.run(there)).toBeUndefined();
      const { branch, commit } = ABOUT;
      const { threadId } = PLACE;
      expect(yield* next.running).toEqual({
        isApp: false,
        branch,
        commit,
        threadId,
        what: "Lights",
        published: "0.1.0",
        isOverSigned: false,
      });
      yield* next.goBack;
      expect(started).toEqual([build.name, "0.1.0"]);

      // It has ended by itself after its agent knew that it runs.
      yield* fail(build.name);
      yield* on("0.1.0");
      expect(told).toMatchObject([{ source: "loft", text: expect.stringContaining("no such pier") }]);
    }),
  );

  it.effect("says why one did not get well, also to who waits on the server that came back", () =>
    Effect.gen(function* () {
      const { on, bundle, started, told, fail } = yield* machine;
      const builds = yield* on("0.1.0");
      const build = yield* builds.bring(PLACE, "Lights", bundle());
      const other = yield* builds.bring({ ...PLACE, callId: CallId.make("other") }, "Boats", bundle());
      const waiting = yield* Effect.forkChild(builds.run(build), { startImmediately: true });
      yield* untilStarted(started, build.name);
      const busy = yield* Effect.flip(builds.run(other));
      expect(busy.message).toContain(build.name);
      yield* fail(build.name);
      expect(yield* Fiber.join(waiting)).toMatchObject({ why: "It ended with code 1", log: "no such pier" });
      const again = yield* on("0.1.0");
      expect(yield* again.wasRun(build)).toBe(true);
      expect(yield* again.run(build)).toMatchObject({ why: "It ended with code 1" });
      // The call says it, so there is no message beside that.
      expect(told).toEqual([]);
      expect(started).toEqual([build.name]);
      const second = yield* Effect.forkChild(again.run(other), { startImmediately: true });
      yield* untilStarted(started, other.name);
      expect(started).toEqual([build.name, other.name]);
      yield* Fiber.interrupt(second);
    }),
  );
});
