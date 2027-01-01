import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { BESIDE } from "../site/launching.ts";

class StartupFailed extends Schema.TaggedError<StartupFailed>()("StartupFailed", { message: Schema.String }) {}

const handoff = Command.make(
  "bun-handoff",
  { current: Argument.File("current", { mustExist: true }), next: Argument.File("next") },
  Effect.fn("handoff")(function* ({ current, next }) {
    const database = yield* Config.Redacted("LOFT_DATABASE_URL");
    if (!/^postgres(ql)?:\/\//.test(Redacted.value(database))) {
      return yield* Effect.fail("Set LOFT_DATABASE_URL to a PostgreSQL address.");
    }
    const port = yield* Config.Port("LOFT_PORT");
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const requested = yield* Deferred.make<void>();
    const replace = () => Deferred.doneUnsafe(requested, Effect.void);
    process.on("SIGUSR2", replace);
    yield* Effect.addFinalizer(() => Effect.sync(() => process.off("SIGUSR2", replace)));

    const start = Effect.fnUntraced(function* (file: string, beside: boolean) {
      const child = yield* spawner.spawn(
        ChildProcess.make(file, {
          env: {
            [BESIDE]: String(beside),
            LOFT_HOST: "127.0.0.1",
            LOFT_PORT: String(port),
            LOFT_BUN_REUSE_PORT: "true",
          },
          extendEnv: true,
          stdin: "ignore",
          stderr: "inherit",
          detached: false,
        }),
      );
      const ready = yield* Deferred.make<void, StartupFailed>();
      const marker = `LOFT_BUN_READY=${child.pid}`;
      // Keep reading after the marker so the server never blocks on a full pipe.
      yield* child.stdout.pipe(
        Stream.decodeText,
        Stream.splitLines,
        Stream.runForEach((line) => (line === marker ? Deferred.succeed(ready, undefined) : Effect.void)),
        Effect.ensuring(
          Deferred.fail(ready, new StartupFailed({ message: "The server stopped before it was ready." })),
        ),
        Effect.forkScoped,
      );
      yield* Deferred.await(ready).pipe(
        Effect.timeout("2 minutes"),
        Effect.tapError(() => Effect.ignore(child.kill({ killSignal: "SIGKILL" }))),
      );
      if (!(yield* child.isRunning)) {
        return yield* new StartupFailed({ message: "The server stopped during startup." });
      }
      yield* Console.log(marker);
      return child;
    });

    const before = yield* start(current, false);
    const swap = yield* Effect.raceFirst(Effect.as(Deferred.await(requested), true), Effect.as(before.exitCode, false));
    if (!swap) {
      return yield* Effect.fail("The first server stopped before the update.");
    }
    const keep = () => Effect.as(Console.error("The new server didn't start. The first one stays."), before);
    const after = yield* start(next, true).pipe(
      Effect.catchTags({ PlatformError: keep, StartupFailed: keep, TimeoutError: keep }),
    );
    if (after !== before) {
      if (yield* before.isRunning) {
        yield* before.kill({ killSignal: "SIGTERM" });
      }
      yield* Console.log(`LOFT_BUN_RETIRED=${before.pid}`);
    }
    if ((yield* after.exitCode) !== 0) {
      return yield* Effect.fail("The server stopped with an error.");
    }
  }),
).pipe(
  Command.withDescription("Start a Bun binary and replace it once on SIGUSR2"),
  Command.run({ version: "dev" }),
  Effect.scoped,
  Effect.provide(BunServices.layer),
);

BunRuntime.runMain(handoff);
