import type { Environment } from "@loft/domain/Environment";
import * as ByteSource from "@loft/utils/ByteSource";
import { makeTurns } from "@loft/utils/turns";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeBringing } from "./bringing.ts";
import { BroughtProgram } from "./BroughtProgram.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { EnvironmentFiles } from "./EnvironmentFiles.ts";
import { EnvironmentPrograms } from "./EnvironmentPrograms.ts";
import { unavailable, unreachable } from "./failures.ts";

export const makeBroughtProgram = Effect.fn("makeBroughtProgram")(function* () {
  const connections = yield* EnvironmentConnections;
  const files = yield* EnvironmentFiles;
  const programs = yield* EnvironmentPrograms;
  const bringTo = yield* makeBringing();
  // Two that come at once are not to bring it twice.
  const inTurn = yield* makeTurns<string>();

  const bring = <E>(environment: Environment, begins: Effect.Effect<void, E>) =>
    Effect.gen(function* () {
      const { os, arch } = yield* connections.status(environment);
      // Nothing may be written in the home folder of a person.
      const { home } = yield* connections.opened(environment);
      const ways = {
        isMade: environment.target._tag === "Made",
        endsWell: (argv: ReadonlyArray<string>) =>
          programs.print(environment, argv, { cwd: "~", timeout: Duration.seconds(30), maxSize: 1000 }).pipe(
            Effect.map(({ exitCode }) => exitCode === 0),
            Effect.catchTag("FileFailed", () => Effect.succeed(false)),
          ),
        write: (path: string, bytes: Uint8Array) =>
          files.writeFile(environment, path, ByteSource.fromBytes(bytes)).pipe(
            Effect.andThen(files.makeExecutable(environment, [path])),
            Effect.catchTag("FileFailed", (error) => Effect.fail(unreachable(environment)(error))),
          ),
        failed: (detail: string) => unavailable(environment, "Unreachable", detail),
      };
      return yield* bringTo({ os, arch, home }, ways, begins);
    }).pipe(inTurn(environment.id));
  return BroughtProgram.of({ in: bring });
});

export const BroughtProgramLive = Layer.effect(BroughtProgram, makeBroughtProgram());
