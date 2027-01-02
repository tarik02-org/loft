import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { expect, layer } from "@effect/vitest";

import { Brought } from "./Brought.ts";
import { serveControl } from "./control.ts";
import type { Answer, Ask, Now } from "./control.ts";
import { layerOwnServer, OwnServer } from "./OwnServer.ts";
import { makePlace } from "./place.ts";
import { ServiceManager } from "./ServiceManager.ts";

const built = (version: string) => DateTime.makeUnsafe(Number(version));

const freePort = Effect.gen(function* () {
  const { address } = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0 });
  return address._tag === "UnixPathAddress" ? 0 : address.port;
}).pipe(Effect.scoped);

/** A computer whose system starts a launcher that has no server, and only says so. `broken` never gets well. */
const computer = Effect.fnUntraced(function* (broken?: string) {
  const fs = yield* FileSystem.FileSystem;
  const scope = yield* Effect.scope;
  const folder = yield* fs.makeTempDirectoryScoped();
  const env = ConfigProvider.layer(
    ConfigProvider.fromUnknown({ HOME: folder, LOFT_SERVICE_DIR: `${folder}/loft`, PATH: "/usr/bin" }),
  );
  const place = yield* makePlace("linux").pipe(Effect.provide([env, NodeCrypto.layer]));
  const done: Array<string> = [];
  let now: Now | undefined;
  let launcher: Scope.Closeable | undefined;
  let isPut = false;

  const answer = Effect.fnUntraced(function* (
    ask: Ask,
  ): Effect.fn.Return<Answer, Effect.Error<ReturnType<typeof fs.makeDirectory>>> {
    if (now === undefined) {
      return { _tag: "Refused", why: "Loft is still starting" };
    }
    if (ask._tag === "Look") {
      return now;
    }
    if (ask._tag === "Take") {
      done.push(`take ${ask.version}`);
      if (ask.version === broken) {
        const versions = `${place.data}/versions`;
        yield* fs.makeDirectory(versions, { recursive: true });
        const failed = JSON.stringify({ version: broken, why: "It broke.", log: "" });
        yield* fs.writeFileString(`${versions}/failed.json`, failed);
      } else {
        now = { ...now, version: ask.version, built: built(ask.version), isOnTrial: true };
      }
    }
    return { _tag: "Heard" };
  }, Effect.orDie);
  const manager = ServiceManager.of({
    put: Effect.sync(() => {
      const isOther = !isPut;
      isPut = true;
      return isOther;
    }),
    start: Effect.gen(function* () {
      done.push("start");
      const { version } = JSON.parse(yield* fs.readFileString(place.about));
      now = { _tag: "Now", version, built: built(version), isWell: true, isOnTrial: false };
      launcher = yield* Scope.fork(scope);
      yield* serveControl(place.control, answer).pipe(Scope.provide(launcher));
    }).pipe(Effect.orDie),
    halt: Effect.suspend(() => {
      done.push("halt");
      return Effect.as(launcher === undefined ? Effect.void : Scope.close(launcher, Exit.void), true);
    }),
    remove: Effect.sync(() => {
      done.push("remove");
      isPut = false;
    }),
  });
  /** The server as the app sees it that has brought this version. */
  const app = Effect.fnUntraced(function* (version: string) {
    const program = `${folder}/app-${version}`;
    yield* fs.writeFileString(program, version);
    const brought = Brought.of({
      about: { version, built: built(version) },
      program,
      unpack: (to) => Effect.orDie(fs.makeDirectory(to, { recursive: true })),
    });
    const own = layerOwnServer(place).pipe(
      Layer.provide([Layer.succeed(ServiceManager, manager), Layer.succeed(Brought, brought), NodeCrypto.layer]),
      Layer.provide(env),
    );
    const { install, ...rest } = yield* Layer.build(own).pipe(
      Effect.flatMap((context) => OwnServer.pipe(Effect.provide(context))),
    );
    return {
      ...rest,
      install: (port?: number) =>
        Effect.provide(
          install(port, () => Effect.void),
          env,
        ),
    };
  });
  /** What the launcher does once a version has lasted. */
  const lasts = Effect.sync(() => {
    now = now === undefined ? undefined : { ...now, isOnTrial: false };
  });
  return { fs, place, done, app, lasts, program: fs.readFileString(place.program) };
});

layer(NodeServices.layer, { excludeTestServices: true })((it) => {
  it.effect("is installed once, however often somebody asks for it, and has what an app brings that is newer", () =>
    Effect.gen(function* () {
      const { app, done, lasts, program, fs, place } = yield* computer();
      const port = yield* freePort;
      expect(yield* (yield* app("2")).install(port)).toMatchObject({ state: "running", version: "2" });
      expect(yield* (yield* app("2")).install()).toMatchObject({
        state: "running",
        address: `http://localhost:${port}`,
      });
      expect(done).toEqual(["start"]);
      expect(yield* (yield* app("1")).install()).toMatchObject({ version: "2" });
      expect(done).toEqual(["start"]);
      expect(yield* (yield* app("3")).install()).toMatchObject({ version: "3", problem: null });
      expect(done).toEqual(["start", "take 3"]);
      // The one before is still there, to go back to.
      expect(yield* program).toBe("2");
      yield* lasts;
      yield* (yield* app("3")).install();
      expect(yield* program).toBe("3");

      // A directory stands in for the file Windows still has open for the running launcher.
      yield* fs.makeDirectory(`${place.program}.before`);
      yield* fs.writeFileString(`${place.program}.before/running`, "2");
      yield* (yield* app("4")).install();
      yield* lasts;
      yield* (yield* app("4")).install();
      expect(yield* program).toBe("4");
    }),
  );

  it.effect("goes on with the version before where the newer one breaks, says so, and tries that no more", () =>
    Effect.gen(function* () {
      const { app, done, fs, place } = yield* computer("3");
      yield* (yield* app("2")).install(yield* freePort);
      const told = { state: "running", version: "2", problem: "Loft 3 didn't start, so 2 continues. It broke." };
      const newer = yield* app("3");
      expect(yield* newer.install()).toMatchObject(told);
      expect(yield* newer.state).toMatchObject(told);
      expect(yield* newer.install()).toMatchObject(told);
      yield* fs.writeFileString(`${place.data}/versions/failed.json`, "{");
      expect(yield* newer.state).toMatchObject({ state: "running", version: "2", problem: null });
      expect(done).toEqual(["start", "take 3"]);
    }),
  );

  it.effect("says that somebody else has its port, and leaves nothing behind", () =>
    Effect.gen(function* () {
      const { app, done, fs, place } = yield* computer();
      const { address } = yield* NodeSocketServer.make({ host: "127.0.0.1", port: 0 });
      const port = address._tag === "UnixPathAddress" ? 0 : address.port;
      const { words } = yield* Effect.flip((yield* app("2")).install(port));
      expect(words).toContain(`Another program uses port ${port}`);
      expect(done).toEqual([]);
      expect(yield* fs.exists(place.root)).toBe(false);
    }),
  );

  for (const config of ["missing", "invalid", "unreadable"]) {
    it.effect(`does not remove files when service.json is ${config}`, () =>
      Effect.gen(function* () {
        const { app, fs, place, done } = yield* computer();
        const own = yield* app("2");
        yield* fs.makeDirectory(place.bin, { recursive: true });
        yield* fs.writeFileString(place.program, "another program");
        if (config === "invalid") {
          yield* fs.writeFileString(place.config, "{");
        } else if (config === "unreadable") {
          yield* fs.makeDirectory(place.config);
        }

        for (const withData of [false, true]) {
          const result = yield* Effect.exit(own.remove(withData));
          expect(yield* fs.readFileString(place.program)).toBe("another program");
          expect(Exit.isFailure(result)).toBe(true);
        }
        expect(done).toEqual([]);
        if (config === "missing") {
          expect(yield* own.state).toMatchObject({ state: "none" });
        } else {
          expect((yield* Effect.flip(own.state)).words).toContain(place.config);
        }
      }),
    );
  }

  it.effect("does not follow a link to somebody else's data", () =>
    Effect.gen(function* () {
      const { app, fs, place } = yield* computer();
      const own = yield* app("2");
      yield* own.install(yield* freePort);
      const other = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${other}/program`);
      yield* fs.writeFileString(`${other}/program/other`, "mine");
      yield* fs.remove(place.data);
      yield* fs.symlink(other, place.data);

      const result = yield* Effect.exit(own.remove(false));
      expect(yield* fs.readFileString(`${other}/program/other`)).toBe("mine");
      expect(Exit.isFailure(result)).toBe(true);
    }),
  );

  it.effect("does not treat a broken reinstall as data left by an earlier removal", () =>
    Effect.gen(function* () {
      const { app, fs, place } = yield* computer();
      const own = yield* app("2");
      yield* own.install(yield* freePort);
      yield* own.remove(false);
      yield* own.install(yield* freePort);
      yield* fs.remove(place.config);

      const result = yield* Effect.exit(own.remove(true));
      expect(yield* fs.exists(place.data)).toBe(true);
      expect(Exit.isFailure(result)).toBe(true);
    }),
  );

  it.effect("can delete retained data later without deleting unrelated files", () =>
    Effect.gen(function* () {
      const { app, fs, place } = yield* computer();
      const own = yield* app("2");
      yield* own.install(yield* freePort);
      yield* fs.writeFileString(`${place.root}/notes`, "mine");
      yield* fs.writeFileString(`${place.bin}/other`, "mine");
      yield* fs.writeFileString(`${place.root}/deleting`, "mine");
      yield* fs.writeFileString(`${place.data}/secrets.key`, "key");
      yield* fs.writeFileString(place.log, "log");
      yield* own.remove(false);
      expect(yield* fs.exists(`${place.data}/secrets.key`)).toBe(true);

      yield* (yield* app("3")).remove(true);
      expect(yield* fs.exists(place.data)).toBe(false);
      expect(yield* fs.exists(place.log)).toBe(false);
      expect(yield* fs.readFileString(`${place.root}/notes`)).toBe("mine");
      expect(yield* fs.readFileString(`${place.root}/deleting`)).toBe("mine");
      expect(yield* fs.readFileString(`${place.bin}/other`)).toBe("mine");
    }),
  );

  it.effect("deletes a link in the data, and nothing that it leads to", () =>
    Effect.gen(function* () {
      const { app, fs, place } = yield* computer();
      const own = yield* app("2");
      yield* own.install(yield* freePort);
      const project = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${project}/notes`, "mine");
      yield* fs.makeDirectory(`${place.data}/files`);
      yield* fs.symlink(project, `${place.data}/files/project`);
      yield* fs.symlink(`${project}/notes`, `${place.data}/notes`);

      yield* own.remove(true);
      expect(yield* fs.exists(place.root)).toBe(false);
      expect(yield* fs.readFileString(`${project}/notes`)).toBe("mine");
    }),
  );

  it.effect("says where data is left that can't be deleted, has no new Loft take it, and deletes it later", () =>
    Effect.gen(function* () {
      const { app, fs, place } = yield* computer();
      const own = yield* app("2");
      yield* own.install(yield* freePort);
      const closed = `${place.data}/files`;
      yield* fs.makeDirectory(closed);
      yield* fs.writeFileString(`${closed}/kept`, "kept");
      yield* fs.chmod(closed, 0o500);

      const problem = yield* Effect.flip(own.remove(true));
      expect(problem.words).toContain(place.deleting);
      expect(problem.words).not.toContain(`${place.data} `);
      expect(yield* fs.exists(place.data)).toBe(false);

      yield* fs.chmod(`${place.deleting}/files`, 0o700);
      yield* own.remove(true);
      expect(yield* fs.exists(place.root)).toBe(false);
    }),
  );

  it.effect("stays stopped until somebody starts it, and is removed without what Loft keeps", () =>
    Effect.gen(function* () {
      const { app, fs, place } = yield* computer();
      const own = yield* app("2");
      yield* own.install(yield* freePort);
      yield* fs.writeFileString(`${place.data}/secrets.key`, "key");
      expect(yield* own.stop).toMatchObject({ state: "stopped" });
      expect(yield* own.start).toMatchObject({ state: "running" });
      yield* own.remove(false);
      expect(yield* own.state).toMatchObject({ state: "none" });
      expect(yield* fs.exists(place.program)).toBe(false);
      expect(yield* fs.exists(`${place.data}/secrets.key`)).toBe(true);
      yield* own.install(yield* freePort);
      yield* own.remove(true);
      expect(yield* fs.exists(place.root)).toBe(false);
    }),
  );
});
