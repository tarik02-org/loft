import { notesOf } from "@loft/domain/Updatable";
import type { HarnessRepository } from "@loft/domain/Harness";
import { readReleasePlace } from "@loft/domain/ReleasePlace";
import type { ReleasePlace } from "@loft/domain/ReleasePlace";
import { Rejected } from "@loft/domain/error";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as ErrorText from "@loft/utils/ErrorText";
import { sha256 } from "@noble/hashes/sha2.js";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { hostOf, makeRepositoryReleases } from "../credentials/repositoryReleases.ts";
import { isNamedBy } from "./releaseFiles.ts";
import { RepositoryPrograms } from "./RepositoryPrograms.ts";
import { unpackProgram } from "./unpackProgram.ts";

/** After as long without a word nothing more comes. */
const SILENCE = Duration.minutes(1);

const failed = (detail: string) => new SetupFailed({ detail });

const placeOf = ({ address }: Pick<HarnessRepository, "address">): Effect.Effect<ReleasePlace> =>
  // Nothing else is kept.
  Effect.orDie(Effect.fromNullishOr(readReleasePlace(address)));

export const makeRepositoryPrograms = Effect.fn("makeRepositoryPrograms")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { all, at, ask } = yield* makeRepositoryReleases({ by: "updates", at: "Harnesses" });
  /** Its SHA-256, as `bytes` go into a file. */
  const kept = Effect.fnUntraced(function* <E>(bytes: Stream.Stream<Uint8Array, E>, file: string) {
    const hash = sha256.create();
    let size = 0;
    yield* bytes.pipe(
      Stream.tap((some) =>
        Effect.sync(() => {
          hash.update(some);
          size += some.length;
        }),
      ),
      Stream.run(fs.sink(file)),
    );
    return { sha256: Hex.encode(hash.digest()), size };
  });

  const fetched = Effect.fn("RepositoryPrograms.get")(function* (
    repository: HarnessRepository,
    tag: string,
    name: string,
    tell: (part: number) => void,
  ) {
    const place = yield* placeOf(repository);
    const host = hostOf(place);
    const release = yield* at(place, repository.credential, tag);
    const file = release.files.find((one) => isNamedBy(repository.file, tag)(one.name));
    if (file === undefined) {
      return yield* failed(`The release ${tag} has no file ${repository.file}.`);
    }
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "loft-program-" });
    const archive = path.join(folder, "archive");
    const response = yield* Effect.flatMap(
      ask(file.request, host),
      HttpClientResponse.matchStatus({
        200: (answer) => Effect.succeed(answer),
        orElse: ({ status }) => Effect.fail(failed(`${host} answered ${status} when it was asked for ${file.name}.`)),
      }),
    );
    const whole = Number(response.headers["content-length"] ?? 0);
    const stopped = failed(`${host} stopped in the middle.`);
    let got = 0;
    const bytes = response.stream.pipe(
      Stream.catchTag("HttpClientError", () => Stream.fail(stopped)),
      Stream.timeoutOrElse({ duration: SILENCE, orElse: () => Stream.fail(stopped) }),
      Stream.tap((some) =>
        Effect.sync(() => {
          got += some.length;
          tell(whole > 0 ? Math.min(got / whole, 1) : 0);
        }),
      ),
    );
    const [come, said] = [yield* kept(bytes, archive), yield* file.sha256];
    if (said !== undefined && said !== come.sha256) {
      return yield* failed(`${file.name} isn't what ${host} says it is, or it's incomplete.`);
    }
    const program = yield* unpackProgram(archive, folder, name);
    // The host compares what it gets with this.
    const hash = sha256.create();
    yield* Stream.runForEach(fs.stream(program), (some) => Effect.sync(() => hash.update(some)));
    return {
      bytes: Stream.catchTag(fs.stream(program), "PlatformError", (error) => Stream.fail(failed(ErrorText.of(error)))),
      size: Number((yield* fs.stat(program)).size),
      sha256: Hex.encode(hash.digest()),
    };
  });

  const newestInPrograms = Effect.fn("RepositoryPrograms.newest")(function* (
    repository: Pick<HarnessRepository, "address" | "credential">,
  ) {
    const releases = yield* all(yield* placeOf(repository), repository.credential);
    const newest = releases.find(({ isPrerelease }) => !isPrerelease) ?? releases[0];
    return newest === undefined
      ? yield* new Rejected({ reason: { _tag: "Unavailable" }, detail: `${repository.address} has no release yet` })
      : {
          tag: newest.tag,
          notes: notesOf(newest.body, newest.page),
          release: newest.release,
          names: newest.files.map(({ name }) => name),
        };
  });

  const get = Effect.fnUntraced(function* (
    repository: HarnessRepository,
    tag: string,
    name: string,
    tell: (part: number) => void,
  ) {
    return yield* fetched(repository, tag, name, tell).pipe(
      Effect.catchTags({
        NotFound: () => failed(`${repository.address} has no release ${tag} any more, or needs a login.`),
        Rejected: ({ detail }) => failed(detail),
        // What the system says, such as that the disk is full.
        PlatformError: (error) => failed(`It could not be written: ${ErrorText.of(ErrorText.causesOf(error).at(-1))}`),
      }),
      // One by one: the scope of who asks is to stay, as its end clears the folder.
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
  });

  return RepositoryPrograms.of({ newest: newestInPrograms, get });
});

export const RepositoryProgramsLive = Layer.effect(RepositoryPrograms, makeRepositoryPrograms()).pipe(
  Layer.provide(FetchHttpClient.layer),
);
