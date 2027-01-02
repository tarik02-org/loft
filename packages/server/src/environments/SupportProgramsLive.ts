import { packagedDaemon } from "@earendil-works/pi-env";
import { REPOSITORY } from "@loft/domain/ReleaseFiles";
import { bySha256, makeDownload, tidyUnused } from "@loft/plugin/server/Download";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Digest from "effect/crypto/Digest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { allowsLocal } from "../site/allowsLocal.ts";
import { DataDirectory } from "../site/DataDirectory.ts";
import { gunzipped } from "../site/gunzipped.ts";
import { NEEDED_HERE, placeInBundle, Support, SUPPORT_FILE } from "../site/Support.ts";
import { ReleaseAddress } from "./ReleaseAddress.ts";
import { SupportPrograms } from "./SupportPrograms.ts";

/** Shorter than what Pi waits for its daemon. It is got further meanwhile. */
const ANSWERED = Duration.seconds(45);

const decodeSupport = Schema.decodeEffect(Support);
type Program = Support["programs"][string];
/** Two versions of Loft with the same program have one file. */
const versionOf = (name: string, { packed }: Program) => `${name}-${packed.slice(0, 16)}`;

export const makeSupportPrograms = Effect.fn("makeSupportPrograms")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const address = yield* ReleaseAddress;
  const scope = yield* Effect.scope;
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof makeDownload>>>();
  const link = Option.getOrUndefined(yield* Config.option(Config.String("LOFT_LINK_DIR")));
  /** What somebody puts here by hand is taken before anything is asked for it. */
  const folder = path.join((yield* DataDirectory).path, "support");
  const ready = path.join(folder, "ready");
  const daemons = path.dirname(path.dirname(packagedDaemon({ platform: "linux", arch: "x64" })));

  const supportIn = Effect.fnUntraced(function* (at: string) {
    const text = yield* fs
      .readFileString(path.join(at, SUPPORT_FILE))
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.undefined));
    return text === undefined ? undefined : yield* decodeSupport(text);
  });

  const addressOf = Effect.fnUntraced(function* (release: string, file: string) {
    const other = yield* address.now;
    if (other === undefined) {
      const url = UrlPath.make`https://github.com/${UrlPath.segments(REPOSITORY)}/releases/download/${release}/${file}`;
      return { url, name: "GitHub" };
    }
    const url = UrlPath.make`${UrlPath.raw(other.url.replace(/\/+$/, ""))}/${file}`;
    return { url, name: new URL(url).host, sign: other.sign };
  });

  const downloads = new Map<string, Effect.Success<ReturnType<typeof makeWhole>>>();
  const makeWhole = Effect.fnUntraced(
    function* (release: string, name: string, one: Program) {
      const { file, packed } = one;
      // Windows starts nothing without its ending.
      const program = path.basename(placeInBundle(name));
      const download = yield* makeDownload({
        folder: ready,
        version: versionOf(name, one),
        file: program,
        what: file,
        address: addressOf(release, file),
        byHand: path.join(folder, file),
        integrity: bySha256(packed),
        unpack: (archive, into) =>
          gunzipped(fs.stream(archive), () => new SetupFailed({ detail: `${file} can't be unpacked.` })).pipe(
            Stream.run(fs.sink(path.join(into, program), { mode: 0o755 })),
          ),
      });
      const whole = download.ready.pipe(
        Effect.catchTag("SetupFailed", ({ detail }) =>
          Effect.fail(
            new SetupFailed({
              detail: `${detail} Try again later, update Loft, or put ${file} of release ${release} into ${folder} on Loft's server.`,
            }),
          ),
        ),
      );
      return { there: download.there, whole };
    },
    Scope.provide(scope),
    Effect.provideContext(services),
  );
  const downloadOf = Effect.fnUntraced(function* (release: string, name: string, one: Program) {
    const key = `${release} ${versionOf(name, one)}`;
    const known = downloads.get(key) ?? (yield* makeWhole(release, name, one));
    downloads.set(key, known);
    return known;
  });

  const own = link === undefined ? undefined : yield* Effect.orDie(supportIn(link));
  const all = Object.entries(own?.programs ?? {});
  yield* Effect.gen(function* () {
    // Before anything is tidied: Loft may have been off for longer than what nobody uses stays.
    const now = (yield* Clock.currentTimeMillis) / 1000;
    yield* Effect.forEach(all, ([name, one]) =>
      Effect.catchReason(
        fs.utimes(path.join(ready, versionOf(name, one)), now, now),
        "PlatformError",
        "NotFound",
        () => Effect.void,
      ),
    );
    yield* tidyUnused(ready);
  }).pipe(
    Effect.when(fs.exists(ready)),
    Effect.ignore({ log: "Warn", message: "Programs that this version doesn't use were not deleted" }),
  );
  const came = new Map<string, Effect.Success<ReturnType<typeof downloadOf>>>();
  /** What was asked for since this version is here, and so has to be there for the next one too. */
  const inUse = new Set<string>();
  if (own !== undefined) {
    for (const [name, one] of all) {
      const download = yield* downloadOf(own.release, name, one);
      came.set(name, download);
      // What is there already is not to be tidied away while this server runs.
      if (Option.isSome(yield* download.there)) {
        // Whoever needs it may not have connected again yet.
        inUse.add(name);
      }
    }
  }

  const inPackage = Effect.fnUntraced(function* (name: string) {
    const place = name.startsWith("pi-env-")
      ? path.join(path.dirname(daemons), placeInBundle(name))
      : link === undefined
        ? undefined
        : path.join(link, name);
    return place !== undefined && (yield* Effect.orDie(fs.exists(place))) ? place : undefined;
  });

  /** They belong to this version of Loft, and do not change while it runs. */
  const hashes = new Map<string, string>();
  const sha256 = Effect.fn("SupportPrograms.sha256")(function* (name: string) {
    const known = hashes.get(name);
    if (known !== undefined) {
      return known;
    }
    const place = yield* inPackage(name);
    const hash =
      place === undefined
        ? own?.programs[name]?.sha256
        : yield* Effect.orDie(Effect.flatMap(fs.readFile(place), (bytes) => digest.digestHex(Digest.sha256, bytes)));
    if (hash !== undefined) {
      hashes.set(name, hash);
    }
    return hash;
  });

  const here = NEEDED_HERE.get(`${process.platform}-${process.arch}`) ?? [];
  const isHere = yield* Effect.orDie(allowsLocal);

  const pathOf = Effect.fn("SupportPrograms.path")(function* (name: string) {
    inUse.add(name);
    const place = yield* inPackage(name);
    if (place !== undefined) {
      return place;
    }
    const download = came.get(name);
    return download === undefined
      ? yield* new SetupFailed({ detail: `This Loft was built without ${name}.` })
      : yield* download.whole;
  });
  const soon = Effect.fn("SupportPrograms.soon")(function* (name: string) {
    return yield* pathOf(name).pipe(
      Effect.timeoutOrElse({
        duration: ANSWERED,
        orElse: () => new SetupFailed({ detail: `Loft is still downloading ${name}. Try again in a minute.` }),
      }),
    );
  });
  const ahead = Effect.fn("SupportPrograms.ahead")(function* (name: string) {
    inUse.add(name);
    if (!came.has(name)) {
      return;
    }
    yield* pathOf(name).pipe(
      Effect.catchTag("SetupFailed", ({ detail }) =>
        Effect.logWarning("A program for another system did not come", { name, detail }),
      ),
      Effect.forkIn(scope),
    );
  });

  const prepare = Effect.fn("SupportPrograms.prepare")(function* (bundle: string) {
    const next = yield* Effect.catchTag(
      supportIn(path.join(bundle, "link")),
      ["PlatformError", "SchemaError"],
      (error) =>
        Effect.fail(new SetupFailed({ detail: `${SUPPORT_FILE} of the new version can't be read: ${error.message}` })),
    );
    for (const name of inUse) {
      const one = next?.programs[name];
      if (next !== undefined && one !== undefined) {
        yield* (yield* downloadOf(next.release, name, one)).whole;
      }
    }
  });

  if (isHere) {
    yield* Effect.forEach(here, ahead, { discard: true });
  }
  return SupportPrograms.of({ sha256, path: pathOf, soon, ahead, prepare });
});

export const SupportProgramsLive = Layer.effect(SupportPrograms, makeSupportPrograms()).pipe(
  Layer.provide(FetchHttpClient.layer),
);
