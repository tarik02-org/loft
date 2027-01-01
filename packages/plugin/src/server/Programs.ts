/* oxlint-disable effecttsgo/unstable-api-usage -- Only the runner boundary sees the cluster protocol. */
import * as Cause from "effect/Cause";
import {
  AlreadyProcessingMessage,
  EntityNotAssignedToRunner,
  MailboxFull,
  PersistenceError,
  RunnerUnavailable,
} from "effect/cluster/ClusterError";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";

import { Opening } from "../Opening.ts";
import type { SetupFailed } from "./Setup.ts";

/** Somebody has called as a program. Anybody can: who it is, it has to show. */
export interface ProgramCall {
  /** The address of this Loft that it called, for what it signs. */
  readonly origin: string;
  /** The pin of the key with which this Loft answered it (`@loft/domain/ownTls`), for the same; `null` where a proxy did, or nobody. */
  readonly pin: string | null;
  readonly socket: Socket.Socket;
  /**
   * Waits until this server was told to stop, or answers by another key. The program is to call once more then: another server
   * is there or comes, or it is to know this one by the key of now. This call goes on until the server ends.
   */
  readonly ending: Effect.Effect<void>;
}

/** A program that runs on somebody's machine and calls this Loft, at `/api/program/<name>`. */
export interface CallingProgram {
  /** Loft gives out those that it was built with: `ProgramFiles.ts` in the server has their names. */
  readonly name: string;
  /** Speaks with one that has called. The connection is closed once this ends. */
  readonly hear: (call: ProgramCall) => Effect.Effect<void, Socket.SocketError, Scope.Scope>;
  /**
   * What else it needs, which Loft gives out at `/link/files/<name>` as it does the program itself: to everybody, and so is
   * the reason if it fails. Answers where the file is on this server, or nothing for a name that is not its own.
   */
  readonly file?: (name: string) => Effect.Effect<string | undefined, SetupFailed>;
}

/** Takes the calls of a program that the plugin has on other machines. */
export class Programs extends Opening<
  Programs,
  CallingProgram,
  {
    /**
     * Where the script is that gets the program and starts it with a word, for `scriptCommand` of `@loft/domain/ownTls`.
     * `null` if this Loft was built without it. The one for PowerShell is for `scriptCommandForWindows`.
     */
    readonly script: (
      name: string,
      word: string,
      reader?: "shell" | "powershell",
    ) => Effect.Effect<{ readonly path: string; readonly pin: string | null } | null>;
    /** The version that this Loft gives out, if it is newer than that one, and nothing otherwise. */
    readonly newer: (name: string, than: string) => Effect.Effect<string | undefined>;
    /**
     * The one for a computer that calls itself `linux` and `x86_64`, for a program that gets it at `/link/files/<file>` and puts
     * it in its own place. Nothing if no key of Loft has signed it.
     */
    readonly signed: (
      name: string,
      computer: { readonly system: string; readonly arch: string },
    ) => Effect.Effect<{ readonly file: string; readonly sha256: string; readonly signature: string } | undefined>;
  }
>()("@loft/plugin/server/Programs") {}

/** Entity registrations last for the lifetime of the runner, even if a plugin is turned off and on. */
export const ProgramHost = Context.Reference<
  | {
      readonly scope: Scope.Scope;
      registrations: Context.Context<never>;
    }
  | undefined
>("@loft/plugin/server/ProgramHost", { defaultValue: () => undefined });

/** Failures of the route, not of the program at its other end. */
export const runnerFailures = [
  "MailboxFull",
  "AlreadyProcessingMessage",
  "PersistenceError",
  "EntityNotAssignedToRunner",
] as const;

export type RunnerFailure = MailboxFull | AlreadyProcessingMessage | PersistenceError | EntityNotAssignedToRunner;

const deadline = <A, E, R>(call: Effect.Effect<A, E, R>, duration: Duration.Input) =>
  Effect.timeoutOrElse(call, {
    duration,
    orElse: () => Effect.fail(new PersistenceError({ cause: new Cause.TimeoutError() })),
  });

const isRunnerFailure = Schema.is(
  Schema.Union([MailboxFull, AlreadyProcessingMessage, PersistenceError, EntityNotAssignedToRunner]),
);

// A runner error can carry an entire envelope. Never log payloads, tokens or headers.
const report = (operation: string, failure: RunnerFailure) => {
  const cause = failure._tag === "PersistenceError" ? failure.cause : failure;
  if (EntityNotAssignedToRunner.is(cause)) {
    return Effect.logDebug("Program route moved", { operation });
  }
  const reason = RunnerUnavailable.is(cause) || Cause.isTimeoutError(cause) ? cause._tag : failure._tag;
  return Effect.logError("Program route failed", { operation, reason });
};

export const remote = <A, E, R>(
  operation: string,
  call: Effect.Effect<A, E, R>,
  duration: Duration.Input = "15 seconds",
) =>
  Effect.tapError(deadline(call, duration), (error) =>
    isRunnerFailure(error) ? report(operation, error) : Effect.void,
  );

/** An infallible local API cannot return a fabricated empty list or acknowledge a lost write. */
export const required = <A, R>(
  operation: string,
  call: Effect.Effect<A, RunnerFailure, R>,
  duration?: Duration.Input,
) => remote(operation, call, duration).pipe(Effect.catchTag(runnerFailures, Effect.die));

/** The handshake must arrive promptly. Once open, a silent terminal may be perfectly healthy. */
export const remoteStream = <A, E, R>(operation: string, stream: Stream.Stream<A, E, R>) =>
  Stream.transformPull(stream, (pull) =>
    Effect.sync(() => {
      let opening = true;
      return Effect.suspend(() => {
        if (!opening) {
          return pull;
        }
        opening = false;
        return deadline(pull, "15 seconds");
      });
    }),
  ).pipe(Stream.tapError((error) => (isRunnerFailure(error) ? report(operation, error) : Effect.void)));

/** One outstanding request per direction. Asking for the next frame acknowledges the preceding one. */
export const makeSequence = Effect.fnUntraced(function* <A, E>(lost: E) {
  const scope = yield* Effect.scope;
  const lock = yield* Semaphore.make(1);
  let last: Fiber.Fiber<A, E> | undefined;
  let next = 0;

  return Effect.fnUntraced(
    function* (sequence: number, run: Effect.Effect<A, E>) {
      if (last !== undefined && sequence === next - 1) {
        return yield* Fiber.join(last);
      }
      if (sequence !== next) {
        return yield* Effect.fail(lost);
      }
      if (last !== undefined) {
        yield* Fiber.await(last);
      }

      // Losing the RPC must not cancel an accepted write or forget which result to send again.
      const accepted = yield* Effect.uninterruptible(
        Effect.gen(function* () {
          last = yield* Effect.forkIn(run, scope);
          next++;
          return last;
        }),
      );
      return yield* Fiber.join(accepted);
    },
    Semaphore.withPermits(lock, 1),
  );
});
