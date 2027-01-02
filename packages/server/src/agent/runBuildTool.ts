import { MAX_SIZE } from "@loft/domain/Attachment";
import type { ThreadId } from "@loft/domain/Thread";
import { BACK_PATH } from "@loft/domain/Update";
import * as Tool from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import { gunzipped } from "../site/gunzipped.ts";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Tar from "effect/encoding/Tar";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Access } from "../access/Access.ts";
import { missingMigrations } from "../database/Database.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { Site } from "../site/Site.ts";
import { loftVersion } from "../site/version.ts";
import { DeveloperMode } from "../updates/DeveloperMode.ts";
import { OwnBuilds } from "../updates/OwnBuilds.ts";
import { describeFailed } from "../updates/describeFailed.ts";
import { asOwn, turnedOff } from "./developing.ts";
import { Places } from "./Places.ts";
import type { Place } from "./Places.ts";

/** A bundle has some two thousand. */
const MOST_FILES = 10_000;
const AT_ONCE = 8;

const WHY_NOT = {
  Clustered:
    "This Loft runs on several servers, and a build of an agent would run on only one of them. Try it on a Loft that is a single server.",
  NotLaunched:
    "This Loft was started without its launcher, as from its sources, so it cannot start another one in its place. The image, the binaries and `server/launcher.mjs` of a bundle can. A build of the app alone would do: `pnpm build` makes it.",
} as const;

/** Lets an agent have a build of Loft that it has made take the place of this one, once the person agrees. */
export const makeRunBuild = Effect.fn("makeRunBuild")(function* (threadId: ThreadId) {
  const builds = yield* OwnBuilds;
  const { isOn, untilOff } = yield* DeveloperMode;
  const { named } = yield* Places;
  const access = yield* Access;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const site = yield* Site;
  const { hide } = yield* KnownSecrets;
  const own = yield* Effect.orDie(loftVersion);
  const missing = yield* missingMigrations;

  /** Has all that a path names in a folder of this server. */
  const unpack = (place: Place, from: string) =>
    Effect.fnUntraced(
      function* (into: string) {
        const write = Effect.fnUntraced(function* <E>(
          name: string,
          body: Stream.Stream<Uint8Array, E>,
          isProgram: boolean,
        ) {
          // Nothing of it leads out of there.
          const file = path.join(into, path.join("/", name));
          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          yield* Stream.run(body, fs.sink(file, { mode: isProgram ? 0o755 : 0o644 }));
        });
        const { isFolder, files } = yield* place.filesAt(from, MOST_FILES);
        if (isFolder) {
          yield* Effect.forEach(
            files,
            (file) =>
              Effect.scoped(
                Effect.flatMap(place.openFile(PosixPath.join(from, file.path), MAX_SIZE), (opened) =>
                  write(file.path, ByteSource.content(opened), file.isExecutable),
                ),
              ),
            { concurrency: AT_ONCE, discard: true },
          );
          return;
        }
        const archive = yield* place.openFile(from, MAX_SIZE);
        yield* gunzipped(ByteSource.content(archive), () => Tool.failed(`${from} is no .tar.gz`)).pipe(
          Stream.pipeThroughChannel(Tar.decode()),
          Stream.runForEach(({ header, body }) =>
            header.type === "File" ? write(header.path, body, (header.mode & 0o100) !== 0) : Effect.void,
          ),
        );
      },
      Effect.scoped,
      Effect.catchTag(["ToolFailure", "PlatformError", "TarError"], Tool.toFailure),
    );

  return Tool.own({
    name: "run_build",
    description:
      "Have the Loft that you run in replaced by a build of it that you have made, once the person agrees. `pnpm build` makes the app alone, which is shown at once and stops nobody; take it where only the app has changed. `pnpm bundle` makes all of it: conversations go on in that, and if it does not get well, the one before comes back, and you are told why.",
    input: Schema.Struct({
      at: Schema.optionalKey(Schema.String),
      path: Schema.NonEmptyString.annotate({
        description:
          "Of the folder `packages/web/dist` or `packages/server/dist/loft`, or a `.tar.gz` of it, which is faster from elsewhere",
      }),
      what: Schema.NonEmptyString.annotate({
        description: "What is new in it, in a sentence: the person decides by it",
      }),
    }),
    resumable: true,
    leavable: true,
    run: Effect.fnUntraced(function* ({ at, path: from, what }, { callId }) {
      const place = { threadId, callId };
      if (!(yield* isOn)) {
        return yield* turnedOff;
      }
      const brought = Effect.gen(function* () {
        const before = yield* builds.of(place);
        if (before !== undefined) {
          return before;
        }
        const where = yield* named(threadId, at);
        yield* where.canBeUsed;
        return yield* Effect.catchTag(
          builds.bring(place, what, unpack(where, from)),
          ["Rejected", "ToolFailure"],
          Tool.toFailure,
        );
      });
      const build = yield* brought;
      const { isApp } = build;
      const why = builds.whyNot(build);
      if (why !== undefined) {
        yield* builds.remove(build);
        return yield* Tool.failed(WHY_NOT[why]);
      }
      if (!(yield* builds.wasRun(build))) {
        const { version, source, migrations } = build;
        const resumes = yield* Tool.CallResumes;
        yield* Effect.catchTag(missing(migrations), ["MigrationError", "SqlError"], Tool.toFailure).pipe(
          Effect.flatMap((lacking) =>
            access.check(place, {
              ...asOwn("run_build", what),
              installs: { _tag: "Build", isApp, ...source, version, migrations: lacking },
            }),
          ),
          Effect.raceFirst(Effect.andThen(untilOff, turnedOff)),
          Effect.onError(() => (resumes() ? Effect.void : builds.remove(build))),
        );
      }
      // Another version may have been started meanwhile, and what nobody needed was tidied away with that.
      const failure = yield* Effect.catchTag(builds.run(yield* brought), "Rejected", Tool.toFailure);
      if (isApp) {
        return `Loft shows your build of the app now, on all devices, until another version of Loft starts. Pages that are open offer to load it. If it stays blank, ${site.home}${BACK_PATH} leads the person back.`;
      }
      return failure === undefined
        ? "Loft runs your build now. If it ends by itself within ten minutes, the one before comes back, and you are told."
        : yield* Tool.failed(hide(describeFailed(own, failure)));
    }),
  });
});
