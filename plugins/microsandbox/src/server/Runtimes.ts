import * as Digest from "effect/crypto/Digest";
import { Addresses } from "@loft/plugin/server/Addresses";
import { bySha256, makeDownload } from "@loft/plugin/server/Download";
import { Folder } from "@loft/plugin/server/Folder";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { Self } from "@loft/plugin/Self";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { STATUSES } from "@loft/plugin/statuses";

import { fileOf, inRelease, RELEASES, RELEASES_OPTION, TARGETS } from "../Runtime.ts";
import type { Runtime, Target } from "../Runtime.ts";
import { TOPICS } from "../topics.ts";

const ARCHIVE = "microsandbox.tar.gz";
/** Shorter than what most proxies wait for an answer. It is got further meanwhile, and there the next time. */
const ANSWERED = Duration.seconds(45);

/** `msb` and libkrunfw for the servers, which Loft gets once as the first of them asks. */
export class Runtimes extends Context.Service<
  Runtimes,
  {
    readonly version: string;
    /** Where the file is that is given out by this name; nothing if there is none. Why not is for everybody to read. */
    readonly file: (name: string) => Effect.Effect<string | undefined, SetupFailed>;
    /** Why this Loft did not get it the last time, for who is signed in. */
    readonly troubleOf: (target: string) => string | undefined;
  }
>()("@loft/plugin-microsandbox/server/Runtimes") {}

const isTarget = (text: string): text is Target => TARGETS.some((target) => target === text);

export const makeRuntimes = Effect.fn("makeRuntimes")(function* (runtime: Runtime) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const addresses = yield* Addresses;
  const { tell } = yield* Self;
  const own = yield* Effect.scope;
  const { version, sha256 } = runtime;
  const folder = path.join(yield* (yield* Folder).path, "runtime");
  const troubles = new Map<Target, string>();

  const of = Effect.fnUntraced(function* (target: Target) {
    const { there, ready } = yield* makeDownload({
      folder,
      version: `${version}-${target}`,
      file: ARCHIVE,
      what: `the release ${version} of microsandbox`,
      address: Effect.map(addresses.get(RELEASES_OPTION), (from = RELEASES) => {
        const url = `${from.replace(/\/+$/, "")}/${inRelease(runtime, target)}`;
        return { url, name: url };
      }),
      integrity: bySha256(sha256[target]),
      // The library of the program unpacks it there, and wants it as it is.
      unpack: (archive, into) => fs.rename(archive, path.join(into, ARCHIVE)),
    });
    // What is there already is not to be tidied away while this server runs.
    yield* there;
    const say = Effect.fnUntraced(function* (trouble: string | undefined) {
      if (troubles.get(target) === trouble) {
        return;
      }
      if (trouble === undefined) {
        troubles.delete(target);
      } else {
        troubles.set(target, trouble);
        yield* Effect.logWarning("A release of microsandbox did not come", { target, detail: trouble });
      }
      yield* Effect.andThen(tell(TOPICS.servers), tell(STATUSES));
    });
    const told = ready.pipe(
      Effect.tapError(({ detail }) => say(detail)),
      Effect.tap(() => say(undefined)),
      // Which address was asked is nothing to whoever is not signed in.
      Effect.catchTag(
        "SetupFailed",
        () =>
          new SetupFailed({
            detail: `This Loft cannot get microsandbox ${version} now. Why is at this server, under Environments`,
          }),
      ),
    );
    // Its trouble is told also if nobody waits any more.
    const file = Effect.forkIn(told, own).pipe(
      Effect.flatMap(Fiber.join),
      Effect.timeoutOrElse({
        duration: ANSWERED,
        orElse: () => Effect.fail(new SetupFailed({ detail: `This Loft is still getting microsandbox ${version}` })),
      }),
    );
    return { file };
  });
  const files = new Map<string, Effect.Effect<string, SetupFailed>>();
  for (const target of TARGETS) {
    files.set(fileOf(runtime, target), (yield* of(target)).file);
  }

  const file: Runtimes["Service"]["file"] = Effect.fnUntraced(function* (name) {
    return yield* files.get(name) ?? Effect.undefined;
  });
  const troubleOf = (target: string) => (isTarget(target) ? troubles.get(target) : undefined);

  return Runtimes.of({ version, file, troubleOf });
});

export const RuntimesLive = (runtime: Runtime) =>
  Layer.effect(Runtimes, makeRuntimes(runtime)).pipe(
    Layer.provide(Layer.merge(NodeServices.layer, Digest.layerWebCrypto)),
  );
