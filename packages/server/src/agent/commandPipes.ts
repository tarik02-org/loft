import { EnvironmentUnavailable, type Environment } from "@loft/domain/Environment";
import type { ToolFailure } from "@loft/engine/Tool";
import type { ProgramStart } from "@loft/plugin/server/EnvironmentProvider";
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
import { makeLiveMask, maskText } from "../secrets/mask.ts";

type Failure = Effect.Error<Spawner.ChildProcessHandle["exitCode"]>;

const unsupported = (description: string, cause?: ToolFailure) =>
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- ChildProcessSpawner requires PlatformError.
  PlatformError.badArgument({ module: "Commands", method: "spawn", description, cause });

const systemError = (
  method: "spawn" | "wake" | "exitCode" | "read" | "write",
  _tag: "NotFound" | "PermissionDenied" | "WouldBlock" | "BadResource",
  description: string,
  cause?: ToolFailure | EnvironmentUnavailable,
) =>
  // oxlint-disable-next-line effecttsgo/unstable-api-usage -- ChildProcessSpawner requires PlatformError.
  PlatformError.systemError({ _tag, module: "Commands", method, description, cause });

export const rejected = (cause: ToolFailure) =>
  Effect.fail(
    cause.isRefused
      ? systemError("spawn", "PermissionDenied", cause.message, cause)
      : unsupported(cause.message, cause),
  );

export const disconnected =
  (method: "wake" | "spawn" | "exitCode", hidden: ReadonlyArray<string>) =>
  ({ environment, reason, detail }: EnvironmentUnavailable) => {
    // The original may hold a transport exception with an unmasked payload.
    const cause = new EnvironmentUnavailable({
      environment: maskText(hidden, environment),
      reason: { _tag: reason._tag },
      detail: maskText(hidden, detail),
    });
    return Effect.fail(
      systemError(
        method,
        reason._tag === "UnknownHostKey" || reason._tag === "ChangedHostKey" || reason._tag === "TurnedOff"
          ? "PermissionDenied"
          : "BadResource",
        cause.message,
        cause,
      ),
    );
  };

const MAX_BYTES = 8 * 1024 * 1024;

// The daemon pushes bytes without backpressure. Fail rather than lose part of a protocol or keep an unlimited backlog.
const pipe = Effect.fnUntraced(function* (
  hidden: ReadonlyArray<string>,
  option: ChildProcess.CommandOutput,
  failure: Deferred.Deferred<never, Failure>,
) {
  const queue = yield* Queue.bounded<Uint8Array, Failure | Cause.Done>(128);
  const mask = hidden.length === 0 ? undefined : makeLiveMask(hidden);
  let buffered = 0;
  const take = (bytes: Uint8Array) => {
    if (option === "ignore" || Deferred.isDoneUnsafe(failure)) {
      return;
    }
    buffered += bytes.byteLength;
    const masked = buffered > MAX_BYTES ? undefined : mask === undefined ? bytes : mask(bytes);
    if (masked === undefined || !Queue.offerUnsafe(queue, masked)) {
      Deferred.doneUnsafe(
        failure,
        Effect.fail(
          systemError("read", "WouldBlock", "Output or masking buffer full. Read both pipes or ignore unused output."),
        ),
      );
    }
  };

  const raw = Stream.map(Stream.fromQueue(queue), (bytes) => {
    buffered -= bytes.byteLength;
    return bytes;
  });
  return {
    stream: Sink.isSink(option) ? Stream.transduce(raw, option) : raw,
    take,
    end: (exit: Exit.Exit<number, Failure>) => {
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
  environment: Environment,
  start: ProgramStart,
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

  const program = yield* open(
    environment,
    start,
    { stdout: out.take, stderr: err.take },
    {
      inheritEnv: options.inheritEnv,
      onExecFailure: (code) => {
        Deferred.doneUnsafe(
          failure,
          Effect.fail(
            systemError(
              "spawn",
              code === 127 ? "NotFound" : "PermissionDenied",
              "The environment could not execute the program.",
            ),
          ),
        );
      },
    },
  ).pipe(Effect.catchTag("EnvironmentUnavailable", disconnected("spawn", hidden)));

  // pi-env acknowledges queueing, not consumption. A slow reader cannot return any of this budget.
  let remaining = MAX_BYTES;
  let writes = 0;
  let closed = options.stdin === "ignore";
  const close = Effect.suspend(() => {
    if (closed) {
      return Effect.void;
    }
    closed = true;
    return program.closeInput;
  });
  const stdin = Sink.forEach((bytes: Uint8Array) =>
    Effect.suspend(() => {
      if (closed) {
        return Effect.fail(systemError("write", "BadResource", "The program no longer accepts input."));
      }
      if (bytes.length === 0) {
        return Effect.void;
      }
      remaining -= bytes.byteLength;
      if (remaining < 0 || ++writes > 8192) {
        const limit = Effect.fail(
          systemError("write", "WouldBlock", "Stdin exceeds the unacknowledged input limit (8 MiB or 8192 writes)."),
        );
        Deferred.doneUnsafe(failure, limit);
        return limit;
      }
      return program.write(bytes);
    }),
  ).pipe(Sink.ensuring(options.endOnDone ? close : Effect.void));
  if (options.stdin === "ignore") {
    yield* program.closeInput;
  }
  if (Stream.isStream(options.stdin)) {
    yield* options.stdin.pipe(
      Stream.onError((cause) => Deferred.failCause(failure, cause)),
      Stream.run(stdin),
      Effect.forkScoped,
    );
  }

  const wait = program.exited.pipe(Effect.catchTag("EnvironmentUnavailable", disconnected("exitCode", hidden)));
  const ended = yield* Effect.raceFirst(wait, Deferred.await(failure)).pipe(
    // Output may have overflowed synchronously, even before the daemon returned its handle.
    Effect.filterOrElse(
      () => !Deferred.isDoneUnsafe(failure),
      () => Deferred.await(failure),
    ),
    Effect.onExit((exit) =>
      Effect.sync(() => {
        closed = true;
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
