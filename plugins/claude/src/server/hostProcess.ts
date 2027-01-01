import type { SpawnedProcess, SpawnOptions } from "@anthropic-ai/claude-agent-sdk";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { OnPrinted, Program, ProgramStart } from "@loft/plugin/server/EnvironmentProvider";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import type { Seat } from "./Place.ts";

type Exits = (code: number | null, signal: NodeJS.Signals | null) => void;
type Fails = (error: Error) => void;
type Listening = readonly ["exit", Exits] | readonly ["error", Fails];

/** Whoever reads what the program prints. */
interface Reader {
  readonly write: (bytes: Uint8Array) => unknown;
  readonly end: () => unknown;
}

const variablesIn = (env: SpawnOptions["env"]): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));

/** Has the SDK work with a program that runs elsewhere, as with one that it has started itself. It starts one. */
export const makeHostProcess = Effect.fnUntraced(function* (
  open: (
    start: ProgramStart,
    on: OnPrinted,
  ) => Effect.Effect<Program<EnvironmentUnavailable>, EnvironmentUnavailable, Scope.Scope>,
  onStderr: (text: string) => void,
): Effect.fn.Return<
  Pick<Seat, "end"> & { readonly start: (asked: SpawnOptions) => SpawnedProcess },
  never,
  Scope.Scope
> {
  const input = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  const output = yield* Queue.unbounded<Uint8Array, Cause.Done>();
  const asked = yield* Deferred.make<SpawnOptions>();
  const killed = yield* Deferred.make<void>();
  const piped = yield* Deferred.make<Reader>();
  const [exits, fails] = [new Set<Exits>(), new Set<Fails>()];
  const [encoder, decoder] = [new TextEncoder(), new TextDecoder()];
  let exitCode: number | null = null;
  let isInputOver = false;
  let isRead = true;

  const over = (exit: Exit.Exit<number | undefined, EnvironmentUnavailable>): void => {
    const failure = Option.getOrUndefined(Exit.findErrorOption(exit));
    if (failure === undefined) {
      exitCode = Exit.isSuccess(exit) ? (exit.value ?? null) : 1;
      exits.forEach((listener) => {
        listener(exitCode, exitCode === null ? "SIGKILL" : null);
      });
    } else {
      fails.forEach((listener) => {
        listener(new Error(failure.message));
      });
    }
    Queue.endUnsafe(output);
  };
  const running = yield* Effect.gen(function* () {
    const { command, args, cwd, env } = yield* Deferred.await(asked);
    const program = yield* open(
      { argv: [command, ...args], ...(cwd === undefined ? {} : { cwd }), env: variablesIn(env) },
      {
        stdout: (bytes) => {
          Queue.offerUnsafe(output, bytes);
        },
        stderr: (bytes) => {
          onStderr(decoder.decode(bytes, { stream: true }));
        },
      },
    );
    yield* Stream.fromQueue(input).pipe(
      Stream.runForEach(program.write),
      Effect.andThen(program.closeInput),
      Effect.forkScoped,
    );
    return yield* program.exited;
  }).pipe(
    Effect.scoped,
    Effect.raceFirst(Effect.as(Deferred.await(killed), undefined)),
    Effect.exit,
    Effect.map(over),
    Effect.forkScoped,
  );

  yield* Effect.gen(function* () {
    const reader = yield* Deferred.await(piped);
    yield* Stream.runForEach(Stream.fromQueue(output), (bytes) =>
      Effect.sync(() => {
        if (isRead) {
          reader.write(bytes);
        }
      }),
    );
    reader.end();
  }).pipe(Effect.forkScoped);

  const listen = (...[event, listener]: Listening): void => {
    if (event === "exit") {
      exits.add(listener);
    } else {
      fails.add(listener);
    }
  };
  // Of both pipes the SDK calls no more than this, and declares all of Node's. Its version is pinned, and tests talk with
  // the program this way. Nothing fails here: a program that is gone says so by its end.
  const stdin = {
    write: (text: string) => Queue.offerUnsafe(input, encoder.encode(text)),
    end: () => {
      isInputOver = true;
      Queue.endUnsafe(input);
    },
    on: () => stdin,
    get writableEnded() {
      return isInputOver;
    },
  };
  const stdout = {
    on: () => stdout,
    off: () => stdout,
    pipe: <Into extends Reader>(into: Into): Into => {
      Deferred.doneUnsafe(piped, Effect.succeed(into));
      return into;
    },
    unpipe: () => {
      isRead = false;
      return stdout;
    },
  };
  return {
    start: (options) => {
      Deferred.doneUnsafe(asked, Effect.succeed(options));
      return {
        // SAFETY: the pinned SDK only writes, ends and checks writableEnded on this input, with an error listener.
        stdin: stdin as unknown as SpawnedProcess["stdin"],
        // SAFETY: the pinned SDK reads by pipe and unpipe, with on and off for listeners.
        stdout: stdout as unknown as SpawnedProcess["stdout"],
        get killed() {
          return Deferred.isDoneUnsafe(killed);
        },
        get exitCode() {
          return exitCode;
        },
        kill: () => Deferred.doneUnsafe(killed, Effect.void),
        on: listen,
        once: listen,
        off: (...[event, listener]: Listening) => {
          if (event === "exit") {
            exits.delete(listener);
          } else {
            fails.delete(listener);
          }
        },
      };
    },
    // Another one may go on with the same files at once, so this one has to be gone.
    end: Effect.andThen(Deferred.succeed(killed, undefined), Fiber.await(running)),
  };
});
