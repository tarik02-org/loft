import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { expect, layer } from "@effect/vitest";
import { waitUntil } from "@loft/domain/testing/waiting";

import { NOT_ALONE } from "../site/launching.ts";
import { BundleAbout } from "../site/BundleAbout.ts";
import { makeAnswering } from "./answering.ts";
import { makeDesk } from "./desk.ts";
import { launching } from "./launching.ts";
import type { Signal } from "./launching.ts";
import { makeVersions } from "./versions.ts";

const encodeAbout = Schema.encodeEffect(BundleAbout);

/**
 * Lets so much time pass until something has come of it, more than once if need be: a server may have done what a test
 * has waited for, and not wait itself yet.
 */
const passing = <E>(time: Duration.Input, isSeen: Effect.Effect<boolean, E>) =>
  Effect.repeat(Effect.andThen(TestClock.adjust(time), isSeen), { until: (is) => is });

/** A folder with these versions, and a launcher on it whose servers only do what a test says. */
const machine = Effect.fnUntraced(function* (...names: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  /** One with a higher number was built later. */
  const writeAbout = Effect.fnUntraced(function* (bundle: string, version: string) {
    const built = DateTime.makeUnsafe(Number.parseInt(version, 10) || 0);
    const about = yield* encodeAbout({ version, built, branch: null, commit: "c0ffee1", migrations: [] });
    yield* fs.writeFileString(`${bundle}/about.json`, about);
  });
  const put = Effect.fnUntraced(function* (name: string) {
    yield* fs.makeDirectory(`${folder}/${name}/server`, { recursive: true });
    yield* fs.writeFileString(`${folder}/${name}/server/server.mjs`, "");
    yield* writeAbout(`${folder}/${name}`, name);
  });
  yield* Effect.forEach(names, put);
  /** What became of it, in turn. */
  const log: Array<string> = [];
  const said = yield* Queue.unbounded<string>();
  const tell = (what: string) => {
    log.push(what);
    Queue.offerUnsafe(said, what);
  };
  const servers: Array<{ readonly hear: (message: unknown) => void; readonly end: (code: number) => void }> = [];
  const published: Array<string | undefined> = [];
  const app = yield* fs.makeTempDirectoryScoped();
  const launch = Effect.fnUntraced(function* (image: string, options?: { readonly keepsNewer: boolean }) {
    const signals = yield* Queue.unbounded<Signal>();
    yield* writeAbout(app, image);
    const own = { name: image, file: `${app}/server/server.mjs`, env: {} };
    const versions = yield* makeVersions(folder, own, options);
    const desk = yield* makeDesk();
    const fiber = yield* Effect.forkChild(
      launching({
        versions,
        signals,
        desk,
        start: (file, env, heard) => {
          const at = servers.push(heard) - 1;
          const version = file.startsWith(app) ? "app" : file.split("/").at(-3);
          published.push(env["LOFT_PUBLISHED"]);
          tell(`${at} starts ${version}${env["LOFT_BESIDE"] === "true" ? " beside" : ""}`);
          return {
            log: Effect.succeed(`log of ${at}`),
            tell: ({ _tag }) => {
              tell(`${at} ${_tag}`);
            },
            kill: (signal) => {
              tell(`${at} ${signal}`);
              if (signal === "SIGKILL") {
                heard.end(1);
              }
            },
          };
        },
      }),
      { startImmediately: true },
    );
    return { signals, fiber, asks: makeAnswering({ desk, versions, folder, signals }) };
  });
  /** Waits until so much has become of it. */
  const until = Effect.fnUntraced(function* (count: number) {
    while (log.length < count) {
      yield* Queue.take(said);
    }
  });
  const hard = (at: number) => servers[at]?.hear({ _tag: "HardRestart" });
  const well = (at: number) => servers[at]?.hear({ _tag: "Well" });
  const wants = (at: number, version: string) => servers[at]?.hear({ _tag: "Start", version });
  const ends = (at: number, code: number) => servers[at]?.end(code);
  const files = Effect.map(fs.readDirectory(folder), (all) => all.toSorted());
  const read = (name: string) => Effect.map(fs.readFileString(`${folder}/${name}`), (text) => JSON.parse(text));
  /** Once one has lasted, and all others that nobody wants are gone: `left` has to be among them. */
  const lasting = (version: string, left: string) =>
    Effect.andThen(
      TestClock.adjust("11 minutes"),
      Effect.gen(function* () {
        const all = yield* files;
        return all.includes("chosen.json") && !all.includes(left) && (yield* read("chosen.json")).version === version;
      }).pipe(waitUntil("the choice and its cleanup", (tidy) => tidy)),
    );
  return { log, published, put, lasting, launch, until, well, wants, hard, ends, files, read };
});

layer(NodeServices.layer)((it) => {
  it.effect("ignores a hard restart unless the launcher was told to allow it", () =>
    Effect.gen(function* () {
      const { launch, until, hard, wants, log } = yield* machine();
      yield* launch("1");
      yield* until(1);
      hard(0);
      wants(0, "1");
      yield* until(2);
      expect(log[1]).toBe("1 starts app beside");
    }).pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({}))),
  );

  it.effect("a hard restart stops both servers and cuts off the one that never gives over", () =>
    Effect.gen(function* () {
      const { launch, until, hard, wants, well, ends, log } = yield* machine();
      const { fiber } = yield* launch("1");
      yield* until(1);
      wants(0, "1");
      yield* until(2);
      well(1);
      yield* until(3);
      hard(1);
      yield* TestClock.adjust("1 second");
      expect(log.slice(3)).toEqual(["0 SIGTERM", "1 SIGTERM"]);
      ends(1, 0);
      yield* TestClock.adjust("10 seconds");
      expect(log.slice(5)).toEqual(["0 SIGKILL"]);
      expect(yield* Fiber.join(fiber)).toBe(1);
    }).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({ LOFT_HARD_RESTART: "true" })),
    ),
  );

  it.effect("restarts the same version beside itself and gives over only when it is well", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants } = yield* machine();
      yield* launch("1");
      yield* until(1);
      well(0);
      wants(0, "1");
      yield* until(2);
      expect(log).toEqual(["0 starts app", "1 starts app beside"]);
      well(1);
      yield* until(3);
      expect(log[2]).toBe("0 GiveOver");
    }),
  );

  it.effect("ends a server that ignores GiveOver so the next restart can begin", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants } = yield* machine();
      yield* launch("1");
      yield* until(1);
      wants(0, "1");
      yield* until(2);
      well(1);
      yield* until(3);
      wants(1, "1");
      yield* TestClock.adjust("30 minutes");
      expect(log.slice(2)).toEqual(["0 GiveOver"]);
      yield* TestClock.adjust("30 seconds");
      expect(log.slice(3)).toEqual(["0 SIGTERM"]);
      yield* TestClock.adjust("10 seconds");
      yield* until(6);
      expect(log.slice(4)).toEqual(["0 SIGKILL", "2 starts app beside"]);
    }),
  );

  it.effect("starts another version beside the one that works, which gives over once the other is well", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends, files, read, put, lasting } = yield* machine("2", "old", "new-4");
      yield* launch("1");
      yield* until(1);
      well(0);
      wants(0, "2");
      yield* until(2);
      expect(log).toEqual(["0 starts app", "1 starts 2 beside"]);
      well(1);
      yield* until(3);
      expect(log[2]).toBe("0 GiveOver");
      yield* lasting("2", "old");
      yield* put("3");
      // One that is wanted meanwhile waits until the first is gone, so that there are never three.
      wants(1, "3");
      yield* TestClock.adjust("1 minute");
      expect(log).toHaveLength(3);
      ends(0, 0);
      yield* until(4);
      expect(log[3]).toBe("2 starts 3 beside");
      expect(yield* read("chosen.json")).toEqual({ version: "2", over: "1", published: "2" });
      expect(yield* files).toEqual(["2", "3", "chosen.json", "new-4"]);
    }),
  );

  it.effect("leaves the version before its files until its server has ended, however long that takes", () =>
    Effect.gen(function* () {
      const { launch, until, well, wants, ends, files, lasting } = yield* machine("2", "3", "old");
      yield* launch("1");
      yield* until(1);
      wants(0, "2");
      yield* until(2);
      well(1);
      yield* until(3);
      ends(0, 0);
      wants(1, "3");
      yield* until(4);
      well(2);
      yield* until(5);
      yield* lasting("3", "old");
      expect(yield* files).toEqual(["2", "3", "chosen.json"]);
      ends(1, 0);
      yield* files.pipe(waitUntil("the version before to go", (all) => !all.includes("2")));
      expect(yield* files).toEqual(["3", "chosen.json"]);
    }),
  );

  it.effect("goes on with the version before where the other does not get well", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends, read, files } = yield* machine("2", "3");
      const { fiber } = yield* launch("1");
      yield* until(1);
      well(0);
      wants(0, "2");
      yield* until(2);
      ends(1, 1);
      yield* until(3);
      wants(0, "3");
      yield* until(4);
      expect(yield* read("failed.json")).toEqual({ version: "2", why: "It ended with code 1", log: "log of 1" });
      yield* passing(
        "3 minutes",
        Effect.sync(() => log.length >= 5),
      );
      expect(log.slice(2)).toEqual(["1 SIGKILL", "2 starts 3 beside", "2 SIGKILL"]);
      ends(0, 0);
      expect(yield* Fiber.join(fiber)).toBe(0);
      expect(yield* read("failed.json")).toEqual({
        version: "3",
        why: "It didn't start within two minutes",
        log: "log of 2",
      });
      // Starting that version by hand isn't a failed restart.
      yield* launch("3");
      yield* until(6);
      expect(yield* files).not.toContain("failed.json");
    }),
  );

  it.effect("starts the version before again where the other ends soon", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends, files } = yield* machine("2");
      yield* launch("1");
      yield* until(1);
      wants(0, "2");
      yield* until(2);
      well(1);
      yield* until(3);
      ends(0, 0);
      ends(1, 3);
      yield* until(5);
      expect(log.slice(3)).toEqual(["1 SIGKILL", "2 starts app"]);
      expect(yield* files).toEqual(["2", "failed.json"]);
    }),
  );

  it.effect("starts another version while one is on trial, and goes back to the last that has lasted", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends, files, read } = yield* machine("1+a", "1+b");
      const { signals } = yield* launch("1");
      yield* until(1);
      wants(0, "1+a");
      yield* until(2);
      well(1);
      yield* until(3);
      ends(0, 0);
      wants(1, "1+b");
      yield* until(4);
      expect(log[3]).toBe("2 starts 1+b beside");
      well(2);
      yield* until(5);
      ends(1, 0);
      ends(2, 1);
      yield* until(7);
      // The first build has never lasted.
      expect(log.slice(5)).toEqual(["2 SIGKILL", "3 starts app"]);
      expect(yield* read("failed.json")).toMatchObject({ version: "1+b" });
      expect(yield* files).not.toContain("chosen.json");
      yield* Queue.offer(signals, "SIGTERM");
      yield* until(8);
      ends(3, 0);
      yield* launch("1");
      yield* until(9);
      expect(log[8]).toBe("4 starts app");
    }),
  );

  it.effect("goes on with a build on trial where the next one does not get well", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends } = yield* machine("1+a", "1+b");
      yield* launch("1");
      yield* until(1);
      wants(0, "1+a");
      yield* until(2);
      well(1);
      yield* until(3);
      ends(0, 0);
      wants(1, "1+b");
      yield* until(4);
      ends(2, 1);
      yield* until(5);
      ends(1, 1);
      yield* until(7);
      expect(log.slice(3)).toEqual(["2 starts 1+b beside", "2 SIGKILL", "1 SIGKILL", "3 starts app"]);
    }),
  );

  it.effect("keeps the published version while a build of an agent runs, and has it back", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends, files, read, published, put, lasting } = yield* machine("2");
      yield* launch("1");
      yield* until(1);
      /** Has one take the place of another, and last. */
      const goOver = Effect.fnUntraced(function* (from: number, version: string) {
        const before = log.length;
        yield* put("left");
        wants(from, version);
        yield* until(before + 1);
        well(from + 1);
        yield* until(before + 2);
        ends(from, 0);
        yield* lasting(version, "left");
      });
      yield* goOver(0, "2");
      expect(published).toEqual([undefined, undefined]);
      yield* put("2+a");
      yield* put("2+b");
      wants(1, "2+a");
      yield* until(4);
      expect(published[2]).toBe("2");
      well(2);
      yield* until(5);
      ends(1, 0);
      yield* lasting("2+a", "2+b");
      expect(yield* read("chosen.json")).toEqual({ version: "2+a", over: "1", published: "2" });
      expect(yield* files).toEqual(["2", "2+a", "chosen.json"]);
      yield* goOver(2, "2");
      expect(log.at(-2)).toBe("3 starts 2 beside");
      // Also the one that the launcher came with, which is not among the folders.
      yield* goOver(3, "1");
      expect(log.at(-2)).toBe("4 starts app beside");
    }),
  );

  it.effect("ends the one before first where the other cannot work beside it", () =>
    Effect.gen(function* () {
      const { log, launch, until, wants, ends } = yield* machine("2");
      yield* launch("1");
      yield* until(1);
      wants(0, "2");
      yield* until(2);
      ends(1, NOT_ALONE);
      yield* until(3);
      expect(log[2]).toBe("0 SIGTERM");
      ends(0, 0);
      yield* until(4);
      expect(log[3]).toBe("2 starts 2");
      ends(2, 1);
      yield* until(6);
      expect(log.slice(4)).toEqual(["2 SIGKILL", "3 starts app"]);
    }),
  );

  it.effect("passes a signal on to all, starts nothing after it, and ends once they have", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends } = yield* machine("2");
      const { signals, fiber } = yield* launch("1");
      yield* until(1);
      wants(0, "2");
      yield* until(2);
      well(1);
      yield* until(3);
      yield* Queue.offer(signals, "SIGTERM");
      yield* until(5);
      ends(1, 0);
      yield* Queue.offer(signals, "SIGINT");
      yield* until(6);
      ends(0, 0);
      expect(yield* Fiber.join(fiber)).toBe(0);
      expect(log.slice(3)).toEqual(["0 SIGTERM", "1 SIGTERM", "0 SIGINT"]);
    }),
  );

  it.effect("begins with the chosen version, unless the image is another one by now", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends, lasting } = yield* machine("2", "old");
      const { signals } = yield* launch("1");
      yield* until(1);
      wants(0, "2");
      yield* until(2);
      well(1);
      yield* until(3);
      ends(0, 0);
      yield* lasting("2", "old");
      yield* Queue.offer(signals, "SIGTERM");
      yield* until(4);
      ends(1, 0);
      yield* launch("1");
      yield* until(5);
      yield* launch("0");
      yield* until(6);
      expect(log.slice(4)).toEqual(["2 starts 2", "3 starts app"]);
    }),
  );

  const OF_SERVICE = { keepsNewer: true };

  it.effect("as a service, starts no older version than has lasted, whatever program is put in its place", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends, lasting } = yield* machine("2", "old");
      const { signals } = yield* launch("1", OF_SERVICE);
      yield* until(1);
      wants(0, "2");
      yield* until(2);
      well(1);
      yield* until(3);
      ends(0, 0);
      yield* lasting("2", "old");
      yield* Queue.offer(signals, "SIGTERM");
      yield* until(4);
      ends(1, 0);
      yield* launch("0", OF_SERVICE);
      yield* until(5);
      yield* launch("3", OF_SERVICE);
      yield* until(6);
      expect(log.slice(4)).toEqual(["2 starts 2", "3 starts app"]);
    }),
  );

  it.effect("as a service, goes on with a newer version that was well as the computer was turned off", () =>
    Effect.gen(function* () {
      const { log, launch, until, well, wants, ends } = yield* machine("2");
      const { signals, fiber } = yield* launch("1", OF_SERVICE);
      yield* until(1);
      wants(0, "2");
      yield* until(2);
      well(1);
      yield* until(3);
      ends(0, 0);
      yield* Queue.offer(signals, "SIGTERM");
      yield* until(4);
      ends(1, 0);
      yield* Fiber.join(fiber);
      yield* launch("1", OF_SERVICE);
      yield* until(5);
      expect(log[4]).toBe("2 starts 2");
    }),
  );

  it.effect("takes a newer version that it is brought from outside, and no older one", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { log, launch, until, well, files } = yield* machine();
      const { asks } = yield* launch("2", OF_SERVICE);
      const answer = yield* asks;
      yield* until(1);
      well(0);
      const at = yield* fs.makeTempDirectoryScoped();
      const bring = Effect.fnUntraced(function* (version: string) {
        const built = DateTime.makeUnsafe(Number(version));
        const about = { version, built, branch: null, commit: "c0ffee1", migrations: [] };
        yield* fs.makeDirectory(`${at}/${version}/server`, { recursive: true });
        yield* fs.writeFileString(`${at}/${version}/about.json`, yield* encodeAbout(about));
        return yield* answer({ _tag: "Take", version, from: `${at}/${version}` });
      });
      expect(yield* bring("1")).toEqual({ _tag: "Heard" });
      expect(yield* bring("3")).toEqual({ _tag: "Heard" });
      yield* until(2);
      expect(log).toEqual(["0 starts app", "1 starts 3 beside"]);
      expect(yield* files).toEqual(expect.arrayContaining(["1", "3"]));
      expect(yield* answer({ _tag: "Look" })).toMatchObject({ _tag: "Now", version: "2", isWell: true });
    }),
  );
});
