import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as PlatformError from "effect/PlatformError";
import type * as ChildProcess from "effect/process/ChildProcess";
import * as Spawner from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import type { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { makeMask, maskText } from "../secrets/mask.ts";

type Failure = Effect.Error<Spawner.ChildProcessHandle["exitCode"]>;

const unsupported = (description: string) =>
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- ChildProcessSpawner requires PlatformError.
  PlatformError.badArgument({ module: "Commands", method: "spawn", description });

export const failed = (description: string, refused = false) =>
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- ChildProcessSpawner requires PlatformError.
  PlatformError.systemError({
    _tag: refused ? "PermissionDenied" : "Unknown",
    module: "Commands",
    method: "spawn",
    description,
  });

// The daemon pushes bytes without backpressure. Fail rather than lose part of a protocol or keep an unlimited backlog.
const pipe = Effect.fnUntraced(function* (
  hidden: ReadonlyArray<string>,
  option: ChildProcess.CommandOutput,
  failure: Deferred.Deferred<never, Failure>,
) {
  const queue = yield* Queue.dropping<Uint8Array, Failure | Cause.Done>(128);
  const mask = makeMask(hidden);
  let offset = 0;
  const offer = (bytes: Uint8Array) => {
    if (!Queue.offerUnsafe(queue, bytes)) {
      Deferred.doneUnsafe(
        failure,
        Effect.fail(failed("Output buffer full. Read both streams while the program runs or ignore unused output.")),
      );
    }
  };

  const raw = Stream.fromQueue(queue);
  return {
    stream: Sink.isSink(option) ? Stream.transduce(raw, option) : raw,
    take: (bytes: Uint8Array) => {
      if (option === "ignore") {
        return;
      }
      if (hidden.length === 0) {
        return offer(bytes);
      }
      for (const chunk of mask.push({ bytes, offset })) {
        offer(chunk.bytes);
      }
      offset += bytes.length;
    },
    end: (exit: Exit.Exit<number, Failure>) => {
      for (const chunk of mask.end()) {
        offer(chunk.bytes);
      }
      if (Exit.isFailure(exit)) {
        Queue.failCauseUnsafe(queue, exit.cause);
      } else {
        Queue.endUnsafe(queue);
      }
    },
  };
});

export const openPipes = Effect.fn("Commands.openPipes")(function* (
  open: EnvironmentPrograms["Service"]["open"],
  environment: Parameters<typeof open>[0],
  start: Parameters<typeof open>[1],
  hidden: ReadonlyArray<string>,
  options: {
    readonly isIntermediate: boolean;
    readonly inheritEnv: boolean;
    readonly stdin: ChildProcess.CommandInput;
    readonly endOnDone: boolean;
    readonly stdout: ChildProcess.CommandOutput;
    readonly stderr: ChildProcess.CommandOutput;
  },
) {
  const failure = yield* Deferred.make<never, Failure>();
  const channel = (option: ChildProcess.CommandOutput) =>
    pipe(options.isIntermediate && !Sink.isSink(option) ? [] : hidden, option, failure);
  const out = yield* channel(options.stdout);
  const err = yield* channel(options.stderr);
  const problem = (error: { readonly message: string }) => failed(maskText(hidden, error.message));
  const program = yield* open(
    environment,
    start,
    { stdout: out.take, stderr: err.take },
    { inheritEnv: options.inheritEnv },
  ).pipe(Effect.mapError(problem));

  const stdin = Sink.forEach(program.write).pipe(Sink.ensuring(options.endOnDone ? program.closeInput : Effect.void));
  if (options.stdin === "ignore") {
    yield* program.closeInput;
  }
  if (Stream.isStream(options.stdin)) {
    yield* Stream.run(options.stdin, stdin).pipe(
      Effect.catchCause((cause) => Deferred.failCause(failure, cause)),
      Effect.forkScoped,
    );
  }

  const ended = yield* Effect.raceFirst(Effect.mapError(program.exited, problem), Deferred.await(failure)).pipe(
    Effect.onExit((exit) =>
      Effect.sync(() => {
        out.end(exit);
        err.end(exit);
      }),
    ),
    Effect.onError(() => program.kill),
    Effect.forkScoped,
  );
  const exitCode = Effect.map(Fiber.join(ended), Spawner.ExitCode);

  return Spawner.makeHandle({
    pid: Spawner.ProcessId(program.pid),
    exitCode,
    exitStatus: Effect.fail(unsupported("The environment reports only an exit code, not signals. Use exitCode.")),
    isRunning: Effect.sync(() => ended.pollUnsafe() === undefined),
    kill: (requested) =>
      requested?.killSignal !== undefined || requested?.forceKillAfter !== undefined
        ? Effect.fail(unsupported("Only stopping the entire process group is supported."))
        : program.kill,
    stdin: options.stdin === "ignore" ? Sink.drain : stdin,
    stdout: out.stream,
    stderr: err.stream,
    all: Stream.merge(out.stream, err.stream),
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
    unref: Effect.fail(unsupported("Scoped programs stop on disconnect. Use startOrAttach for a kept terminal.")),
  });
});
