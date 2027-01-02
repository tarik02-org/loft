import type * as Environment from "@loft/domain/Environment";
import type { OnPrinted, ProgramStart } from "@loft/plugin/server/EnvironmentProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import type { Opened } from "./EnvironmentConnections.ts";
import { FileFailed } from "./EnvironmentFiles.ts";
import { EnvironmentPrograms } from "./EnvironmentPrograms.ts";
import type { PrintOptions } from "./EnvironmentPrograms.ts";
import { EnvironmentShells } from "./EnvironmentShells.ts";
import { unavailable } from "./failures.ts";
import { makeRunningPrograms } from "./runningPrograms.ts";
import type { StartOptions } from "./runningPrograms.ts";

/** What a POSIX shell ends with when there is no such program, or it cannot be run. */
export const NOT_FOUND = 127;
export const NOT_RUNNABLE = 126;

export const makeEnvironmentPrograms = Effect.fn("makeEnvironmentPrograms")(function* () {
  const connections = yield* EnvironmentConnections;

  const running = yield* makeRunningPrograms();
  const { startInBash } = yield* EnvironmentShells;

  const printed = Effect.fnUntraced(function* (
    environment: Environment.Environment,
    argv: ReadonlyArray<string>,
    asked: PrintOptions,
  ) {
    return yield* running.print(yield* connections.opened(environment), environment, argv, asked);
  });

  /** What a program printed that is there on most systems; nothing if it is not, or did not do it. */
  const printedBy = Effect.fn("EnvironmentPrograms.printedBy")(
    (environment: Environment.Environment, argv: ReadonlyArray<string>) =>
      Effect.map(
        printed(environment, argv, { cwd: "~", timeout: Duration.infinity, maxSize: Number.MAX_SAFE_INTEGER }),
        ({ exitCode, text }) => (exitCode === 0 ? text : undefined),
      ),
  );

  const openIn = (
    environment: Environment.Environment,
    opened: Opened,
    start: ProgramStart,
    on: OnPrinted,
    options?: StartOptions,
  ) =>
    running
      .start(opened, environment, start, on, options)
      .pipe(
        Effect.catchTag("FileFailed", (error) =>
          Effect.fail(unavailable(environment, "Unreachable", error.message, error)),
        ),
      );

  const print: EnvironmentPrograms["Service"]["print"] = Effect.fn("EnvironmentPrograms.print")(
    function* (environment, argv, asked) {
      const ran = yield* printed(environment, argv, asked);
      const [program = ""] = argv;
      return ran.exitCode === NOT_FOUND || ran.exitCode === NOT_RUNNABLE
        ? yield* new FileFailed({ message: `${program} did not run: ${ran.error.trim()}` })
        : ran;
    },
  );

  const open: EnvironmentPrograms["Service"]["open"] = Effect.fn("EnvironmentPrograms.open")(
    (environment, start, on, options) =>
      Effect.flatMap(connections.opened(environment), (opened) => openIn(environment, opened, start, on, options)),
  );

  const openCommand: EnvironmentPrograms["Service"]["openCommand"] = Effect.fn("EnvironmentPrograms.openCommand")(
    function* (environment, { command, ...start }, on) {
      const opened = yield* connections.opened(environment);
      const { argv = [], env } = yield* startInBash(environment, opened, command);
      return yield* openIn(environment, opened, { ...start, argv, env: { ...start.env, ...env } }, on);
    },
  );

  return EnvironmentPrograms.of({ print, printedBy, open, openCommand });
});

export const EnvironmentProgramsLive = Layer.effect(EnvironmentPrograms, makeEnvironmentPrograms());
