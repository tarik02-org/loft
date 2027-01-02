import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { waitUntil } from "@loft/domain/testing/waiting";
import { makeHarnessHome } from "@loft/plugin/server/HarnessHome";
import type { HarnessBuild } from "@loft/plugin/server/HarnessHome";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import { BOAT, boat, EnvironmentsHere } from "@loft/plugin/testing/environmentHere";
import { createServer } from "@loft/utils/adapters/NodeHttp";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import * as Tar from "effect/encoding/Tar";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, layer } from "@effect/vitest";

/** Large enough that `curl` writes the first half of it down before it has the other one. */
const PROGRAM = `#!/bin/sh\necho works\n# ${Hex.encode(globalThis.crypto.getRandomValues(new Uint8Array(60_000)))}\n`;

/** As npm packs it. */
const archive = Effect.gen(function* () {
  const packed = yield* Stream.fromIterable([Tar.file("package/rower", PROGRAM, { mode: 0o755 })]).pipe(
    Stream.pipeThroughChannel(Tar.encode()),
    Stream.map((bytes) => new Uint8Array(bytes)),
    Stream.toReadableStreamEffect(),
  );
  const whole = yield* Effect.promise(() =>
    new Response(packed.pipeThrough(new CompressionStream("gzip"))).arrayBuffer(),
  );
  return new Uint8Array(whole);
});

/** Gives the archive, whatever it is asked for, and counts how often. */
class Harbor extends Context.Service<
  Harbor,
  {
    readonly url: string;
    readonly sum: string;
    readonly asked: Array<string>;
    goesOn: Effect.Effect<void>;
    isClosed: boolean;
  }
>()("test/Harbor") {
  static readonly layer = Layer.effect(
    Harbor,
    Effect.gen(function* () {
      const bytes = yield* archive;
      const asked: Array<string> = [];
      const { address, serve } = yield* NodeHttpServer.make(() => createServer(), { port: 0, host: "127.0.0.1" });
      const harbor = {
        url: HttpServer.formatAddress(address),
        sum: Hex.encode(yield* (yield* Digest.Digest).digest(Digest.sha512, bytes)),
        asked,
        goesOn: Effect.void,
        isClosed: false,
      };
      yield* serve(
        Effect.gen(function* () {
          const { method } = yield* HttpServerRequest.HttpServerRequest;
          asked.push(method);
          if (harbor.isClosed) {
            return HttpServerResponse.empty({ status: 503 });
          }
          if (method === "HEAD") {
            return HttpServerResponse.empty({ status: 200, headers: { "content-length": `${bytes.length}` } });
          }
          const half = Math.floor(bytes.length / 2);
          const rest = Stream.fromEffect(Effect.as(harbor.goesOn, bytes.slice(half)));
          return HttpServerResponse.stream(Stream.concat(Stream.make(bytes.slice(0, half)), rest), {
            contentLength: bytes.length,
          });
        }),
      );
      return harbor;
    }),
  );
}

const Services = Layer.mergeAll(EnvironmentsHere, Harbor.layer, FetchHttpClient.layer).pipe(
  Layer.provideMerge(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
);

/** A folder on the boat, and what brings a program there. */
const makeHome = Effect.fnUntraced(function* ({
  version = "1.0.0",
  sum,
  room = 1000,
  hasBuild = true,
  folder,
}: {
  readonly version?: string;
  readonly sum?: string;
  readonly room?: number;
  readonly hasBuild?: boolean;
  readonly folder?: string;
} = {}) {
  const harbor = yield* Harbor;
  const fs = yield* FileSystem.FileSystem;
  const own = folder ?? (yield* fs.makeTempDirectoryScoped());
  const build: HarnessBuild = {
    url: `${harbor.url}/rower.tgz`,
    from: "The harbor",
    sum: ["512", sum ?? harbor.sum],
    inside: "package/rower",
  };
  const home = yield* makeHarnessHome(
    {
      name: "Rower",
      version,
      file: "rower",
      room,
      buildFor: () => Effect.succeed(hasBuild ? build : undefined),
      maker: {
        newest: Effect.succeed("../3.0.0"),
        buildFor: (other) => Effect.succeed(other === "3.0.0" ? build : undefined),
      },
    },
    ["home"],
  );
  const place: HarnessPlace = { environment: BOAT, folder: own, program: null };
  return { ...home, place, folder: own, versions: fs.readDirectory(`${own}/programs`) };
});

layer(Services, { excludeTestServices: true, timeout: "30 seconds" })((it) => {
  it.effect("brings the program there once, as it is", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { asked } = yield* Harbor;
      const { ready, place, folder } = yield* makeHome();
      const { program } = yield* ready(place);
      const before = asked.length;
      yield* ready(place);
      expect({ program, text: yield* fs.readFileString(program), again: asked.length - before }).toEqual({
        program: `${folder}/programs/1.0.0/rower`,
        text: PROGRAM,
        again: 0,
      });
    }),
  );

  it.effect("has it come through Loft where the host cannot get it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bin = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(path.join(bin, "curl"), "#!/bin/sh\nexit 7\n", { mode: 0o755 });
      const harbor = yield* Harbor;
      const { ready, place } = yield* makeHome();
      const { closed, program } = yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          boat.path = `${bin}:/usr/local/bin:/usr/bin:/bin`;
          harbor.isClosed = true;
        }),
        () =>
          Effect.gen(function* () {
            const refused = yield* Effect.flip(ready(place));
            harbor.isClosed = false;
            return { closed: refused.message, ...(yield* ready(place)) };
          }),
        () =>
          Effect.sync(() => {
            delete boat.path;
            harbor.isClosed = false;
          }),
      );
      expect(closed).toBe("The harbor answered 503 when it was asked for Rower.");
      expect(yield* fs.readFileString(program)).toBe(PROGRAM);
    }),
  );

  it.effect("unpacks it on a Mac with the tar of macOS, whatever else is called so there", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const bin = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(path.join(bin, "uname"), '#!/bin/sh\n[ "$1" = -s ] && echo Darwin || echo arm64\n', {
        mode: 0o755,
      });
      yield* fs.writeFileString(path.join(bin, "tar"), "#!/bin/sh\necho 'not a tar archive' >&2\nexit 2\n", {
        mode: 0o755,
      });
      const { ready, place } = yield* makeHome();
      const { program } = yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          boat.path = `${bin}:/usr/local/bin:/usr/bin:/bin`;
        }),
        () => ready(place),
        () =>
          Effect.sync(() => {
            delete boat.path;
          }),
      );
      expect(yield* fs.readFileString(program)).toBe(PROGRAM);
    }),
  );

  it.effect("says how far it is, and whoever waits gets the same one", () =>
    Effect.gen(function* () {
      const harbor = yield* Harbor;
      const go = yield* Deferred.make<void>();
      harbor.goesOn = Deferred.await(go);
      const letGo = Effect.sync(() => {
        harbor.goesOn = Effect.void;
      }).pipe(Effect.andThen(Deferred.succeed(go, undefined)));
      const { ready, whereabouts, place } = yield* makeHome();
      const { first, half, program } = yield* Effect.gen(function* () {
        const asked = yield* whereabouts(place);
        const waiting = yield* Effect.forkChild(ready(place));
        const later = yield* whereabouts(place).pipe(
          waitUntil(
            "half of it",
            (one) => one._tag === "Elsewhere" && one.state._tag === "Getting" && one.state.part > 0,
          ),
        );
        yield* letGo;
        return { first: asked, half: later, program: (yield* Fiber.join(waiting)).program };
      }).pipe(Effect.ensuring(letGo));
      expect(first).toEqual({ _tag: "Elsewhere", state: { _tag: "Getting", part: 0 } });
      expect(half).toMatchObject({ state: { part: expect.closeTo(0.5, 0) } });
      expect(yield* whereabouts(place)).toMatchObject({ _tag: "There", found: { program } });
    }),
  );

  it.effect("leaves nothing of what is not the program, or finds no room, or is for no such machine, and says so", () =>
    Effect.gen(function* () {
      const said = yield* Effect.forEach(
        [{ sum: "00" }, { room: 1e18 }, { hasBuild: false }],
        Effect.fnUntraced(function* (how) {
          const { ready, place, folder } = yield* makeHome(how);
          const { message } = yield* Effect.flip(ready(place));
          const fs = yield* FileSystem.FileSystem;
          return { message, left: yield* Effect.orElseSucceed(fs.readDirectory(`${folder}/programs`), () => []) };
        }),
      );
      expect(said).toEqual([
        { message: "The download isn't Rower, or it's incomplete.", left: [] },
        { message: expect.stringMatching(/^It needs \d+ MB of room, and there are \d+ MB\.$/), left: [] },
        { message: expect.stringMatching(/^Rower isn't available for this system \(.+\)\.$/), left: [] },
      ]);
    }),
  );

  it.effect("keeps an older version for as long as somebody works with it", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const old = yield* makeHome();
      const { program } = yield* old.ready(old.place);
      const next = yield* makeHome({ version: "2.0.0", folder: old.folder });
      const whileUsed = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* spawner.spawn(ChildProcess.make("bash", ["-c", `exec -a '${program}' sleep 30`]));
          yield* next.ready(next.place);
          yield* next.ready(next.place);
          return yield* next.versions;
        }),
      );
      yield* next.ready(next.place);
      expect(whileUsed.toSorted()).toEqual(["1.0.0", "2.0.0"]);
      expect(yield* next.versions).toEqual(["2.0.0"]);
    }),
  );

  it.effect("has a newer one of the maker beside its own while it is tried, and then only the one that is wanted", () =>
    Effect.gen(function* () {
      const { ready, place, versions, programOf, newest } = yield* makeHome();
      const chosen = { ...place, version: "3.0.0" };
      const both = Effect.gen(function* () {
        yield* ready(place);
        yield* ready({ ...chosen, isTried: true });
        yield* ready({ ...chosen, isTried: true });
        return (yield* versions).toSorted();
      });
      expect(yield* both).toEqual(["1.0.0", "3.0.0"]);
      yield* ready(place);
      expect(yield* versions).toEqual(["1.0.0"]);
      expect(yield* both).toEqual(["1.0.0", "3.0.0"]);
      yield* ready(chosen);
      expect(yield* versions).toEqual(["3.0.0"]);
      expect(programOf({ ...chosen, folder: "~/boat" })).toBe("~/boat/programs/3.0.0/rower");

      expect(yield* Effect.flip(ready({ ...place, version: "4.0.0" }))).toMatchObject({
        message: expect.stringContaining("Rower 4.0.0 isn't available"),
      });
      // A name that would lead elsewhere is none.
      expect(yield* Effect.flip(yield* Effect.fromNullishOr(newest))).toMatchObject({ _tag: "SetupFailed" });
    }),
  );

  it.effect("puts a program there that Loft has got itself, and none that is not what it should be", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { asked } = yield* Harbor;
      const { ready, place, versions } = yield* makeHome();
      const before = asked.length;
      const bytes = new TextEncoder().encode(PROGRAM);
      const sha256 = Hex.encode(yield* (yield* Digest.Digest).digest(Digest.sha256, bytes));
      const names: Array<string> = [];
      const by = (sum: string) => ({
        ...place,
        version: "v2.0.0-c0ffee",
        given: (file: string, tell: (part: number) => void) =>
          Effect.sync(() => {
            names.push(file);
            tell(1);
            return { bytes: Stream.make(bytes), size: bytes.length, sha256: sum };
          }),
      });
      expect(yield* Effect.flip(ready(by("00")))).toMatchObject({
        message: "The download isn't Rower, or it's incomplete.",
      });
      const { program } = yield* ready(by(sha256));
      expect(yield* fs.readFileString(program)).toBe(PROGRAM);
      expect([names, yield* versions]).toEqual([["rower", "rower"], ["v2.0.0-c0ffee"]]);
      expect(asked.length).toBe(before);
    }),
  );

  it.effect("takes away nothing that was there before it, whatever that is called", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const old = yield* makeHome();
      const programs = `${old.folder}/programs`;
      /** As a person may have them, with names like ours, from long ago. */
      const theirs = ["mine/notes.txt", "new-things/notes.txt", "0.9.0/rower", ".loft-new-mine/notes.txt"];
      yield* Effect.forEach(theirs, (file) =>
        Effect.gen(function* () {
          const folder = `${programs}/${file.slice(0, file.lastIndexOf("/"))}`;
          yield* fs.makeDirectory(folder, { recursive: true });
          yield* fs.writeFileString(`${programs}/${file}`, "mine", { mode: 0o755 });
          yield* fs.utimes(folder, 1, 1);
        }),
      );
      yield* old.ready(old.place);
      // One that somebody has put something into stays with that.
      yield* fs.writeFileString(`${programs}/1.0.0/notes.txt`, "mine");
      const next = yield* makeHome({ version: "2.0.0", folder: old.folder });
      yield* next.ready(next.place);
      yield* next.ready(next.place);
      const left = yield* Effect.filter([...theirs, "1.0.0/notes.txt", "1.0.0/rower", "2.0.0/rower"], (file) =>
        fs.exists(`${programs}/${file}`),
      );
      expect(left).toEqual([...theirs, "1.0.0/notes.txt", "2.0.0/rower"]);
    }),
  );

  it.effect("does not put a version where something else is already, and says so", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { ready, place, folder } = yield* makeHome();
      yield* fs.makeDirectory(`${folder}/programs/1.0.0`, { recursive: true });
      yield* fs.writeFileString(`${folder}/programs/1.0.0/rower`, "mine", { mode: 0o755 });
      const { message } = yield* Effect.flip(ready(place));
      expect(message).toMatch(/^There is something else at .+\/programs\/1\.0\.0\.$/);
      expect(yield* fs.readFileString(`${folder}/programs/1.0.0/rower`)).toBe("mine");
      expect(yield* fs.readDirectory(`${folder}/programs`)).toEqual(["1.0.0"]);
    }),
  );

  it.effect("leaves a program of one's own as it is", () =>
    Effect.gen(function* () {
      const { asked } = yield* Harbor;
      const { ready, whereabouts, place, programOf } = yield* makeHome();
      const before = asked.length;
      const own = yield* ready({ ...place, program: "/bin/sh" });
      expect(own.program).toBe("/bin/sh");
      expect(yield* whereabouts({ ...place, program: "/nowhere/rower" })).toEqual({
        _tag: "Elsewhere",
        state: { _tag: "Missing" },
      });
      expect(programOf({ folder: "~/boat", program: null })).toBe("~/boat/programs/1.0.0/rower");
      expect(asked.length).toBe(before);
    }),
  );
});
