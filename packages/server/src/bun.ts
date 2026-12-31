import * as BunCrypto from "@effect/platform-bun/BunCrypto";
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Runtime from "effect/Runtime";

import * as NodeCertificates from "./adapters/NodeCertificates.ts";
import * as NodeRsaKeys from "./adapters/NodeRsaKeys.ts";
import { AuthLive } from "./auth/AuthLive.ts";
import { bunFiles } from "./binary/bunFiles.ts";
import { DatabaseLive } from "./database/Database.ts";
import { served } from "./http/serving.ts";
import { patientStop } from "./patientStop.ts";
import { ServicesLive } from "./runtime.ts";
import { OwnTls } from "./secrets/OwnTls.ts";
import { SecretsLive } from "./secrets/SecretsLive.ts";
import { DataDirectoryLive } from "./site/DataDirectoryLive.ts";
import { serverPort, SiteLive } from "./site/SiteLive.ts";
import { TelemetryLive } from "./telemetry/TelemetryLive.ts";

const server = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* serverPort;
    const hostname = yield* Config.String("LOFT_HOST").pipe(Config.withDefault("127.0.0.1"));
    const secure = yield* Config.Boolean("LOFT_BUN_TLS").pipe(Config.withDefault(false));
    const pair = secure ? yield* (yield* OwnTls).now : undefined;
    if (secure && !pair) {
      return yield* Effect.die("No self-signed certificate for this origin");
    }
    return served(undefined, { transport: { pin: pair?.pin } }).pipe(
      Layer.provide(
        BunHttpServer.layer({
          hostname,
          port,
          development: false,
          ...(pair && { tls: { cert: pair.certificates, key: Redacted.value(pair.key) } }),
          websocket: { perMessageDeflate: true },
          gracefulShutdownTimeout: "2 seconds",
        }),
      ),
    );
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
  const services = yield* Layer.build(server);
  return yield* Effect.onInterrupt(Effect.never, () => patientStop.pipe(Effect.provideContext(services), Effect.orDie));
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
