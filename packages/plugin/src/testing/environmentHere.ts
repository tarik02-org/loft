import { EnvironmentId, EnvironmentName, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import type * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { Environments } from "../server/Environments.ts";

// A machine for tests of plugins that run programs on one: it is this one.

export const BOAT: Environment = {
  id: EnvironmentId.make("6a0e0a5c-6d0c-4a51-9d0c-1f3a7b0c2d11"),
  name: EnvironmentName.make("boat"),
  target: { _tag: "Local" },
  zones: NO_ZONE,
};

/** Whether it can be reached, and where its programs are if not where those of the tests are. */
export const boat: {
  isAway: boolean;
  path?: string;
  held?: { asked: number; readonly letGo: Deferred.Deferred<void> };
} = { isAway: false };

/** Has programs there ask for Loft's tools in vain until they are let go, as on a machine that has too much to do. */
export const holdTools = Effect.gen(function* () {
  const held = { asked: 0, letGo: yield* Deferred.make<void>() };
  const letGo = Effect.sync(() => {
    delete boat.held;
    Deferred.doneUnsafe(held.letGo, Effect.void);
  });
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      boat.held = held;
    }),
    () => letGo,
  );
  return { asked: () => held.asked, letGo };
});
const ASKS = '"tools/list"';
const untilLetGo = (bytes: Uint8Array): Effect.Effect<void> =>
  Effect.suspend(() => {
    const { held } = boat;
    if (held === undefined || !new TextDecoder().decode(bytes).includes(ASKS)) {
      return Effect.void;
    }
    held.asked += 1;
    return Deferred.await(held.letGo);
  });

/** Runs programs here in place of there. */
export const EnvironmentsHere = Layer.unwrap(
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const client = yield* HttpClient.HttpClient;
    return Layer.mock(Environments, {
      http: () => Effect.succeed(client),
      use: () => Effect.void,
      open: Effect.fnUntraced(
        function* ({ name }, { argv: [command = "", ...args], cwd, env = {} }, on) {
          if (boat.isAway) {
            return yield* new EnvironmentUnavailable({
              environment: name,
              reason: { _tag: "Unreachable" },
              detail: "nobody answers",
            });
          }
          const input = yield* Queue.unbounded<Uint8Array, Cause.Done>();
          const child = yield* spawner.spawn(
            ChildProcess.make(command, args, {
              ...(cwd === undefined ? {} : { cwd }),
              env: { ...env, ...(boat.path === undefined ? {} : { PATH: boat.path }) },
              extendEnv: true,
              stdin: Stream.fromQueue(input),
              killSignal: "SIGKILL",
            }),
          );
          // Before its input ends, as `pi-env` does it: Claude Code would else ask its model once more, for nobody.
          yield* Effect.addFinalizer(() => Effect.ignore(child.kill({ killSignal: "SIGKILL" })));
          const printed = yield* Effect.all(
            [
              Stream.runForEach(child.stdout, (bytes) =>
                Effect.map(untilLetGo(bytes), () => {
                  on.stdout(bytes);
                }),
              ),
              Stream.runForEach(child.stderr, (bytes) =>
                Effect.sync(() => {
                  on.stderr(bytes);
                }),
              ),
            ],
            { concurrency: "unbounded", discard: true },
          ).pipe(Effect.orDie, Effect.forkScoped);
          return {
            write: (bytes: Uint8Array) => Effect.asVoid(Queue.offer(input, bytes)),
            closeInput: Effect.asVoid(Queue.end(input)),
            exited: Effect.andThen(Fiber.join(printed), Effect.orDie(child.exitCode)),
          };
        },
        Effect.catchTag("PlatformError", (cause) => Effect.die(cause)),
      ),
    });
  }),
).pipe(Layer.provide(FetchHttpClient.layer));
