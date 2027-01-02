import type { Environment } from "@loft/domain/Environment";
import * as ByteSource from "@loft/utils/ByteSource";
import { makeTurns } from "@loft/utils/turns";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BroughtProgram } from "./BroughtProgram.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { EnvironmentFiles } from "./EnvironmentFiles.ts";
import { EnvironmentPrograms } from "./EnvironmentPrograms.ts";
import { unavailable, unreachable } from "./failures.ts";
import { sandboxPrograms } from "./paths.ts";
import { ProgramFiles, PROGRAMS } from "./ProgramFiles.ts";

/** By how Pi's daemon describes a system. */
const FILES: ReadonlyMap<string, string> = new Map([
  ["linux x86_64", PROGRAMS.loft.files["Linux x86_64"]],
  ["linux aarch64", PROGRAMS.loft.files["Linux aarch64"]],
  ["macos aarch64", PROGRAMS.loft.files["Darwin arm64"]],
  ["macos x86_64", PROGRAMS.loft.files["Darwin x86_64"]],
  ["windows x86_64", PROGRAMS.loft.files["Windows x86_64"]],
  // Windows on ARM runs that too.
  ["windows aarch64", PROGRAMS.loft.files["Windows x86_64"]],
]);

export const makeBroughtProgram = Effect.fn("makeBroughtProgram")(function* () {
  const connections = yield* EnvironmentConnections;
  const files = yield* EnvironmentFiles;
  const programs = yield* EnvironmentPrograms;
  const own = yield* ProgramFiles;
  // Two that come at once are not to bring it twice.
  const inTurn = yield* makeTurns<string>();

  const bring = <E>(environment: Environment, begins: Effect.Effect<void, E>) =>
    Effect.gen(function* () {
      const { os, arch } = yield* connections.status(environment);
      // Nothing may be written in the home folder of a person.
      const { home } = yield* connections.opened(environment);
      const name = FILES.get(`${os} ${arch}`);
      const hash = name === undefined ? undefined : (yield* own.hashes("loft"))?.get(name);
      if (name === undefined || hash === undefined) {
        const why =
          name === undefined
            ? `the program loft isn't available for ${os} on ${arch}`
            : "this Loft was built without it";
        return yield* unavailable(environment, "Unreachable", `this needs the program loft there, and ${why}`);
      }
      const folder = environment.target._tag === "Made" ? sandboxPrograms(home) : `${home}/.cache/loft`;
      const path = os === "windows" ? `${home}\\.cache\\loft\\loft-${hash}.exe` : `${folder}/loft-${hash}`;
      // One that is not there, or not whole, says no.
      const isThere = programs
        .print(environment, [path, "ssh", "serve", "--check", hash], {
          cwd: "~",
          timeout: Duration.seconds(30),
          maxSize: 1000,
        })
        .pipe(
          Effect.map(({ exitCode }) => exitCode === 0),
          Effect.catchTag("FileFailed", () => Effect.succeed(false)),
        );
      if (yield* isThere) {
        return path;
      }
      yield* begins;
      const bytes = yield* Effect.catchTag(own.read(name), "SetupFailed", ({ detail }) =>
        Effect.fail(unavailable(environment, "Unreachable", `this needs the program loft there. ${detail}`)),
      );
      const brought = Effect.gen(function* () {
        yield* files.writeFile(environment, path, ByteSource.fromBytes(bytes ?? new Uint8Array()));
        yield* files.makeExecutable(environment, [path]);
      });
      yield* Effect.catchTag(brought, "FileFailed", (error) => Effect.fail(unreachable(environment)(error)));
      return (yield* isThere)
        ? path
        : yield* unavailable(environment, "Unreachable", "the program loft was copied there but doesn't start");
    }).pipe(inTurn(environment.id));
  return BroughtProgram.of({ in: bring });
});

export const BroughtProgramLive = Layer.effect(BroughtProgram, makeBroughtProgram());
