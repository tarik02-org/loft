import * as ErrorText from "@loft/utils/ErrorText";
import { moveFolder } from "@loft/utils/moveFolder";
import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Hex from "effect/encoding/Hex";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { SetupFailed } from "./Setup.ts";

/** After as long without a word nothing more comes. */
const SILENCE = Duration.minutes(1);
/**
 * Another server on this folder may be of another version. Each says once an hour that it uses its own, so what nobody
 * has spoken for since a day goes, and with it what a server that was killed had begun to get.
 */
const USED = Duration.hours(1);
const UNUSED = Duration.days(1);

const ALGORITHMS = { sha256: Digest.sha256, sha512: Digest.sha512 } as const;

type Unwritten = Effect.Error<ReturnType<FileSystem.FileSystem["makeDirectory"]>>;

export interface DownloadOptions {
  /** Has a folder for each version, which is there whole or not at all. */
  readonly folder: string;
  /** What the folder of this one is called. */
  readonly version: string;
  /** What is wanted of it there. */
  readonly file: string;
  /** For people: `the program`. */
  readonly what: string;
  /** Asked for each try, so that another address holds at once. `name` is what people are told of it. */
  readonly address: Effect.Effect<
    {
      readonly url: string;
      readonly name: string;
      /** Puts to the request what the address wants to see. */
      readonly sign?: (request: HttpClientRequest.HttpClientRequest) => HttpClientRequest.HttpClientRequest;
    },
    SetupFailed
  >;
  /** Where somebody may have put the download by hand. It is taken in the place of the address if it is the right one. */
  readonly byHand?: string;
  /** What it has to be, wherever it is from. As in lockfiles of npm. */
  readonly integrity: `${keyof typeof ALGORITHMS}-${string}`;
  /** Has the wanted file in a new folder, from what has come. */
  readonly unpack: (archive: string, into: string) => Effect.Effect<void, Unwritten | SetupFailed>;
}

/** For a checksum as releases have it. */
export const bySha256 = (hex: string): DownloadOptions["integrity"] =>
  `sha256-${Base64.encode(Result.getOrThrow(Hex.decode(hex)))}`;

const failed = (detail: string) => new SetupFailed({ detail });

/** Deletes all in this folder that nobody has used for a day. */
export const tidyUnused = Effect.fn("Download.tidyUnused")(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const now = yield* Clock.currentTimeMillis;
  for (const name of yield* fs.readDirectory(folder)) {
    const one = path.join(folder, name);
    yield* fs.stat(one).pipe(
      Effect.flatMap(({ mtime }) =>
        Option.exists(mtime, (at) => at.getTime() < now - Duration.toMillis(UNUSED))
          ? fs.remove(one, { recursive: true })
          : Effect.void,
      ),
      // What is on its way gets its name meanwhile, and another one may tidy too.
      Effect.catchReason("PlatformError", "NotFound", () => Effect.void),
    );
  }
});

/** Gets something of one version from there, into the folder of all versions: it is whole there then, or not at all. */
export const getWhole = Effect.fn("Download.get")(
  function* (
    { folder: versions, version, file, what, integrity, unpack, byHand }: Omit<DownloadOptions, "address">,
    /** Only asked if nobody has put it there by hand. */
    from: Effect.Effect<{ readonly request: HttpClientRequest.HttpClientRequest; readonly name: string }, SetupFailed>,
    tell: (part: number) => Effect.Effect<void>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const http = yield* HttpClient.HttpClient;
    const digest = yield* Digest.Digest;
    const own = path.join(versions, version);
    yield* fs.makeDirectory(versions, { recursive: true });
    const begun = yield* fs.makeTempDirectoryScoped({ directory: versions, prefix: "new-" });
    const archive = path.join(begun, "archive");

    const [algorithm = "", sum] = integrity.split(/-(.*)/s);
    // SAFETY: the type of `integrity` has no other.
    const by = ALGORITHMS[algorithm as keyof typeof ALGORITHMS];
    const sumOf = (at: string) =>
      Effect.map(
        Effect.flatMap(fs.readFile(at), (bytes) => digest.digest(by, bytes)),
        Base64.encode,
      );

    const fetched = Effect.gen(function* () {
      const { request, name } = yield* from;
      const response = yield* http.execute(request).pipe(
        Effect.catchTag("HttpClientError", () => Effect.fail(failed(`${name} can't be reached.`))),
        Effect.flatMap(
          HttpClientResponse.matchStatus({
            200: (answer) => Effect.succeed(answer),
            orElse: ({ status }) => Effect.fail(failed(`${name} answered ${status} when it was asked for ${what}.`)),
          }),
        ),
      );
      const size = Number(response.headers["content-length"]);
      let got = 0;
      const stopped = failed(`${name} stopped in the middle.`);
      yield* response.stream.pipe(
        Stream.catchTag("HttpClientError", () => Stream.fail(stopped)),
        Stream.timeoutOrElse({
          duration: SILENCE,
          orElse: () => Stream.fail(stopped),
        }),
        Stream.tap((bytes) => {
          got += bytes.length;
          return size > 0 ? tell(Math.min(got / size, 1)) : Effect.void;
        }),
        Stream.run(fs.sink(archive)),
      );
    });
    const isByHand = byHand !== undefined && (yield* fs.exists(byHand)) && (yield* sumOf(byHand)) === sum;
    yield* isByHand ? fs.copyFile(byHand, archive) : fetched;

    if ((yield* sumOf(archive)) !== sum) {
      return yield* failed(`The download isn't ${what}, or it's incomplete.`);
    }
    const whole = path.join(begun, "whole");
    yield* fs.makeDirectory(whole);
    yield* unpack(archive, whole);
    yield* Effect.scoped(Effect.flatMap(fs.open(path.join(whole, file), { flag: "r+" }), (one) => one.sync));
    // Under its name only once it is whole. Another server on the folder may have been sooner.
    yield* moveFolder(whole, own).pipe(
      Effect.catchTag("PlatformError", (error) =>
        Effect.flatMap(fs.exists(path.join(own, file)), (isThere) => (isThere ? Effect.void : Effect.fail(error))),
      ),
    );
    return undefined;
  },
  Effect.scoped,
  // What the system says, such as that the disk is full.
  Effect.catchTag("PlatformError", (error) =>
    Effect.fail(failed(`It could not be written: ${ErrorText.of(ErrorText.causesOf(error).at(-1))}`)),
  ),
);

/** Something of one version that a plugin gets from elsewhere, and keeps in its folder. */
export const makeDownload = Effect.fn("makeDownload")(function* ({ address, ...options }: DownloadOptions) {
  const { folder: versions, version, file } = options;
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof getWhole>>>();
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const own = path.join(versions, version);
  const wanted = path.join(own, file);

  const use = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    yield* fs.utimes(own, now / 1000, now / 1000);
    yield* tidyUnused(versions);
  }).pipe(
    Effect.provideContext(services),
    Effect.ignore({ log: "Warn", message: "What was got for other versions was not looked after" }),
  );
  const scope = yield* Effect.scope;
  let isLookedAfter = false;
  /** For as long as the plugin runs. */
  const used = Effect.suspend(() => {
    if (isLookedAfter) {
      return Effect.succeed(wanted);
    }
    isLookedAfter = true;
    return Effect.as(Effect.forkIn(Effect.repeat(use, Schedule.spaced(USED)), scope), wanted);
  });

  const get = Effect.fnUntraced(function* (tell: (part: number) => Effect.Effect<void>) {
    const from = Effect.map(address, ({ url, name, sign }) => {
      const request = HttpClientRequest.get(url);
      return { request: sign === undefined ? request : sign(request), name };
    });
    yield* getWhole(options, from, tell);
  }, Effect.provideContext(services));

  const there = Effect.flatMap(Effect.orDie(fs.exists(wanted)), (isThere) =>
    isThere ? Effect.asSome(used) : Effect.succeedNone,
  );
  const inTurn = yield* Semaphore.make(1);
  let going: Fiber.Fiber<string, SetupFailed> | undefined;
  /** What is there, or else who gets it. */
  const found = Effect.gen(function* () {
    if (going !== undefined) {
      return going;
    }
    // Somebody may have tidied the folder, or put it there by hand.
    if (yield* Effect.orDie(fs.exists(wanted))) {
      return yield* used;
    }
    const one = yield* get(() => Effect.void).pipe(
      Effect.andThen(used),
      Effect.ensuring(
        Effect.sync(() => {
          going = undefined;
        }),
      ),
      // It goes on also if whoever asked has gone.
      Effect.forkIn(scope),
    );
    going = one;
    return one;
  }).pipe(Semaphore.withPermits(inTurn, 1));

  return {
    /** Where it is, if it is there. */
    there,
    /** Gets it, and answers where it is. */
    get: (tell: (part: number) => Effect.Effect<void>) => Effect.andThen(get(tell), used),
    /** Where it is, for who needs it now. If it is not there, it is got, once for all who ask meanwhile. */
    ready: Effect.gen(function* () {
      const one = yield* found;
      return typeof one === "string" ? one : yield* Fiber.join(one);
    }),
  };
});
