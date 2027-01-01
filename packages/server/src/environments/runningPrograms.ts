import { isConnectionLost, openProcess } from "@earendil-works/pi-env";
import type * as Environment from "@loft/domain/Environment";
import { printedText, runToEnd } from "@loft/plugin/server/EnvironmentProvider";
import type { OnPrinted, ProgramStart } from "@loft/plugin/server/EnvironmentProvider";
import * as ErrorText from "@loft/utils/ErrorText";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { endingOf } from "./ending.ts";
import { canMark, makeEndFinder, withEndMark } from "./endMark.ts";
import type { Opened } from "./EnvironmentConnections.ts";
import { FileFailed } from "./EnvironmentFiles.ts";
import type { PrintOptions } from "./EnvironmentPrograms.ts";
import { unavailable, unconnected } from "./failures.ts";
import { meantFrom } from "./paths.ts";

export interface StartOptions {
  readonly inheritEnv?: boolean;
  readonly onExecFailure?: (code: number) => void;
  /**
   * What it prints may end with any byte, and is waited for on the other side before it says more. So nothing of that is
   * held back, as it is to find the end, and what it printed as it ended may be lost.
   */
  readonly isTalking?: boolean;
}

/** Programs with plain pipes, over whatever connection to an environment there is. */
export const makeRunningPrograms = Effect.fn("makeRunningPrograms")(function* () {
  const random = yield* SecureRandom.SecureRandom;

  /**
   * Runs a program with plain pipes, in the home folder if no other is given, until the scope closes. With `FileFailed`
   * the environment answered, and only this could not begin there, as in a folder that is not there.
   */
  const startProgram = Effect.fnUntraced(function* (
    { connection, home, os }: Opened,
    environment: Environment.Environment,
    what: ProgramStart,
    on: OnPrinted,
    { isTalking = false, inheritEnv = true, onExecFailure }: StartOptions = {},
  ) {
    const nonce = yield* random.uuidV4();
    const isMarked = canMark(os) && !isTalking;
    const ends = { stdout: yield* Deferred.make<number>(), stderr: yield* Deferred.make<number>() };
    const reading = (stream: keyof OnPrinted) => {
      if (!isMarked) {
        return on[stream];
      }
      const find = makeEndFinder(nonce, {
        output: on[stream],
        end: (exitCode, failedToExec) => {
          if (failedToExec) {
            onExecFailure?.(exitCode);
          }
          Deferred.doneUnsafe(ends[stream], Effect.succeed(exitCode));
        },
      });
      return (bytes: Uint8Array) => {
        find(bytes, 0);
      };
    };
    const program = yield* Effect.acquireRelease(
      Effect.tryPromise({
        try: () =>
          openProcess(connection, {
            cwd: meantFrom(home, PosixPath.expandHome(what.cwd ?? "~", home)),
            argv: isMarked ? withEndMark(nonce, what.argv, onExecFailure !== undefined) : what.argv,
            env: { ...what.env },
            inheritEnv,
            onStdout: reading("stdout"),
            onStderr: reading("stderr"),
          }),
        catch: (error) =>
          isConnectionLost(error) ? unconnected(environment)(error) : new FileFailed({ message: ErrorText.of(error) }),
      }),
      (opened) =>
        Effect.sync(() => {
          opened.close();
        }),
    );
    const running = {
      pid: program.pid,
      kill: Effect.sync(() => program.close()),
      write: (bytes: Uint8Array) =>
        Effect.sync(() => {
          program.write(bytes);
        }),
      closeInput: Effect.sync(() => {
        program.closeStdin();
      }),
      exited: endingOf(program.exited, [ends.stdout, ends.stderr], {
        whole: (exitCode) => exitCode,
        otherwise: (end) =>
          end._tag === "Failed"
            ? Effect.fail(unconnected(environment)(end.cause))
            : isMarked
              ? Effect.fail(unavailable(environment, "Unreachable", "what it printed at the end was lost"))
              : Effect.succeed(end.code),
      }),
    };
    return running;
  });

  /** Runs a program to its end, for what it prints. Only what keeps us from knowing that is a failure. */
  const printed = Effect.fnUntraced(function* (
    opened: Opened,
    environment: Environment.Environment,
    argv: ReadonlyArray<string>,
    { cwd, env = {}, timeout, maxSize, input }: PrintOptions,
  ) {
    const [program = ""] = argv;
    const failed = (reason: string) => new FileFailed({ message: `${program} gave no answer: ${reason}` });
    const [out, err] = [printedText({ most: maxSize }), printedText({ most: 10_000 })];
    const running = startProgram(opened, environment, { argv, cwd, env }, { stdout: out.take, stderr: err.take }).pipe(
      Effect.catchTag("FileFailed", ({ message }) => Effect.fail(failed(message))),
      Effect.map(({ write, closeInput, exited }) => ({
        write,
        closeInput,
        exited: Effect.catchTag(exited, "EnvironmentUnavailable", ({ detail }) => failed(detail)),
      })),
    );
    const exitCode = yield* runToEnd(running, {
      input: input === undefined ? undefined : new TextEncoder().encode(input),
      timeout,
      late: (time) => failed(`it took longer than ${time}`),
    });
    return { exitCode, ...out.whole(), error: err.whole().text };
  });

  return { start: startProgram, print: printed };
});
