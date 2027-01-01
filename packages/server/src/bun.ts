import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";

import * as BunSharedPort from "./adapters/BunSharedPort.ts";
import * as NodeCertificates from "./adapters/NodeCertificates.ts";
import * as NodeRsaKeys from "./adapters/NodeRsaKeys.ts";
import { AuthLive } from "./auth/AuthLive.ts";
import { bunFiles } from "./binary/bunFiles.ts";
import { DatabaseLive } from "./database/Database.ts";
import { served } from "./http/serving.ts";
import { atRest, patientStop } from "./patientStop.ts";
import { ServicesLive } from "./runtime.ts";
import { SecretsLive } from "./secrets/SecretsLive.ts";
import { DataDirectoryLive } from "./site/DataDirectoryLive.ts";
import { isOnOwnComputer } from "./site/ownComputer.ts";
import { serverPort, SiteLive } from "./site/SiteLive.ts";
import { TelemetryLive } from "./telemetry/TelemetryLive.ts";

const sharing = Config.Boolean("LOFT_BUN_REUSE_PORT").pipe(Config.withDefault(false));
const server = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* serverPort;
    const hostname = yield* Config.String("LOFT_HOST").pipe(Config.withDefault("127.0.0.1"));
    const reuse = yield* sharing;
    if (
      reuse &&
      (process.platform !== "linux" || Option.isNone(yield* Config.option(Config.Redacted("LOFT_DATABASE_URL"))))
    ) {
      return yield* Effect.die("Bun port sharing requires Linux and PostgreSQL");
    }
    const isHere = yield* isOnOwnComputer;
    return served().pipe(Layer.provideMerge(BunSharedPort.layer(hostname, port, { reusePort: reuse, isHere })));
  }),
).pipe(
  Layer.provideMerge(ServicesLive()),
  Layer.provide(AuthLive()),
  Layer.provide(SiteLive),
  Layer.provideMerge(DatabaseLive),
  Layer.provide(SecretsLive),
  Layer.provide(bunFiles),
  Layer.provide(DataDirectoryLive),
);

Effect.gen(function* () {
  const reuse = yield* sharing;
  const services = yield* Layer.build(server);
  if (reuse) {
    yield* Console.log(`LOFT_BUN_READY=${process.pid}`);
  }
  const exit = Effect.andThen(
    Effect.logWarning("Loft did not finish closing in time and exits now"),
    Effect.sync(() => process.exit(0)),
  );
  const shutdown = reuse
    ? Effect.andThen(
        Effect.flatMap(BunSharedPort.Front, (front) => front.drain),
        atRest(exit),
      )
    : patientStop(exit);
  return yield* Effect.onInterrupt(Effect.never, () =>
    Effect.flatMap(Effect.forkDetach(shutdown), Fiber.join).pipe(Effect.provideContext(services), Effect.orDie),
  );
}).pipe(
  Effect.scoped,
  Effect.provide(
    Layer.provideMerge(
      TelemetryLive,
      Layer.mergeAll(BunServices.layer, BunCrypto.layer, NodeRsaKeys.layer, NodeCertificates.layer),
    ),
  ),
  BunRuntime.runMain({
    teardown: (exit, onExit) => {
      if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) {
        onExit(0);
      } else {
        Runtime.defaultTeardown(exit, onExit);
      }
    },
  }),
);
