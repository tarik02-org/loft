import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as PgClient from "@effect/sql-pg/PgClient";
import { NotAlone } from "@loft/database/migrating";
import { postgresOptions } from "@loft/database/statements";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import * as NodeCertificates from "./adapters/NodeCertificates.ts";
import * as NodeRsaKeys from "./adapters/NodeRsaKeys.ts";
import * as NodeSharedPort from "./adapters/NodeSharedPort.ts";
import { AuthLive } from "./auth/AuthLive.ts";
import * as Ingress from "./cluster/ingress.ts";
import * as Ownership from "./cluster/Ownership.ts";
import { DatabaseLive } from "./database/Database.ts";
import { served } from "./http/serving.ts";
import { atRest, patientStop } from "./patientStop.ts";
import { ServicesLive } from "./runtime.ts";
import { OwnTls } from "./secrets/OwnTls.ts";
import { SecretsLive } from "./secrets/SecretsLive.ts";
import { writePin } from "./secrets/ownPin.ts";
import { DataDirectory } from "./site/DataDirectory.ts";
import { DataDirectoryLive } from "./site/DataDirectoryLive.ts";
import { serverPort, SiteLive } from "./site/SiteLive.ts";
import { hearStops, isBeside, NOT_ALONE, tellLauncher, toGiveOver } from "./site/launching.ts";
import { isOnOwnComputer } from "./site/ownComputer.ts";
import { TelemetryLive } from "./telemetry/TelemetryLive.ts";

/** So long those who still ask something have, once no agent is in the middle of a step. */
const LAST_ANSWERS = Duration.seconds(20);

/** Its cause is in the log already, as JSON where that is wanted, which what `runMain` writes would not be. */
class DidNotStart extends Schema.TaggedError<DidNotStart>()("DidNotStart", {
  /** Whether it only needs the server before it gone. */
  isNotAlone: Schema.Boolean,
}) {
  override readonly [Runtime.errorReported] = false;
  override readonly [Runtime.errorExitCode] = this.isNotAlone ? NOT_ALONE : 1;
}

/** Whoever tells a server to stop, such as systemd or Kubernetes, takes every other code than 0 for a failure. */
const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isSuccess(exit)) {
    // It has given over. Whatever is still open, nobody waits for it.
    process.exit(0);
  } else if (Cause.hasInterruptsOnly(exit.cause)) {
    onExit(0);
  } else {
    Runtime.defaultTeardown(exit, onExit);
  }
};

const occupied = Schema.is(Schema.Struct({ code: Schema.Literal("EADDRINUSE") }));

class InvalidCluster extends Schema.TaggedError<InvalidCluster>()("InvalidCluster", { message: Schema.String }) {}

const isNotAlone = Schema.is(NotAlone);

/**
 * What is larger than a kilobyte is compressed, such as a page of a thread or a list. Each frame begins anew: `ws` sends
 * small ones as they are only then, and an answer that is being written is many of these.
 */
const COMPRESSED = { serverNoContextTakeover: true, threshold: 1024, zlibDeflateOptions: { level: 3 } };

/** What agents are at was waited for before that. A stream that somebody follows never ends by itself. */
const LAST_STREAMS = "2 seconds";

const serve = Effect.fnUntraced(function* (
  address: { readonly host: string; readonly port: number } | { readonly path: string; readonly exclusive: true },
) {
  /** A large file may be on its way for hours; whoever takes it notices if it stops. Node's own limit is five minutes. */
  const http = NodeSharedPort.createServer({ requestTimeout: 0, headersTimeout: 60_000 });

  /** Once nobody has a connection any more over which a request could come. */
  const answered = Effect.callback<void>((resume) => {
    http.onDone(() => {
      resume(Effect.void);
    });
  });

  const runtime = "path" in address ? yield* Scope.fork(yield* Effect.scope) : undefined;
  const ServerLive = served().pipe(
    Layer.provide(
      NodeHttpServer.layer(() => http.server, {
        ...address,
        websocket: { perMessageDeflate: COMPRESSED },
        gracefulShutdownTimeout: LAST_STREAMS,
      }),
    ),
    Layer.provideMerge(ServicesLive()),
    Layer.provide(AuthLive()),
    Layer.provide(SiteLive),
    // Whoever stops asks it for other servers.
    Layer.provideMerge(DatabaseLive),
    Layer.provide(SecretsLive),
    Layer.provide(DataDirectoryLive),
  );

  // By itself it has nobody who would start it again.
  const startsLater = (yield* isBeside)
    ? (cause: Cause.Cause<unknown>) => isNotAlone(Cause.squash(cause))
    : () => false;
  // A span of the start alone: that of a layer goes on for as long as the layer.
  const services = yield* Layer.build(ServerLive).pipe(
    Effect.tapCause((cause) =>
      startsLater(cause)
        ? Effect.logInfo("Loft starts once the server before has ended")
        : Effect.logFatal("Loft did not start", cause),
    ),
    Effect.withSpan("server start"),
    Effect.catchCause((cause) => Effect.fail(new DidNotStart({ isNotAlone: startsLater(cause) }))),
  );
  http.begin();
  const isHere = yield* isOnOwnComputer;
  yield* Context.get(services, OwnTls).each.pipe(
    Stream.runForEach((answering) =>
      Effect.andThen(
        Effect.sync(() => {
          http.answerTls(answering);
        }),
        isHere && answering !== undefined ? Effect.orDie(writePin(answering.pin)) : Effect.void,
      ),
    ),
    Effect.provide(DataDirectoryLive),
    Effect.forkScoped,
  );
  yield* tellLauncher({ _tag: "Well" });
  const exit = Effect.andThen(
    Effect.logWarning("Loft did not finish closing in time and exits now"),
    Effect.sync(() => process.exit(0)),
  );
  // In a fiber of its own: this one is interrupted by then, and could not end a wait that takes too long.
  const stop = Effect.flatMap(Effect.forkDetach(patientStop(exit, runtime)), Fiber.join).pipe(
    Effect.provideContext(services),
  );
  const givenOver = Effect.gen(function* () {
    yield* toGiveOver;
    http.giveOver();
    yield* Effect.logInfo("Loft gives over to another version, and ends once no agent is in the middle of a step");
    yield* atRest(exit, runtime);
    yield* Effect.timeoutOption(answered, LAST_ANSWERS);
  }).pipe(Effect.provideContext(services));
  return yield* Effect.onInterrupt(givenOver, () => Effect.orDie(stop));
});

Effect.gen(function* () {
  yield* hearStops;
  const { port, host, runner } = yield* Config.all({
    port: serverPort,
    host: Config.String("LOFT_HOST").pipe(Config.withDefault("127.0.0.1")),
    runner: Config.option(Config.Port("LOFT_CLUSTER_PORT")),
  }).pipe(
    Effect.tapCause((cause) => Effect.logFatal("Loft did not start", cause)),
    Effect.catchTag("ConfigError", () => Effect.fail(new DidNotStart({ isNotAlone: false }))),
  );

  if (Option.isNone(runner)) {
    return yield* Effect.scoped(serve({ host, port }));
  }
  if (process.platform !== "linux" || host !== "127.0.0.1" || runner.value === 0 || (yield* isOnOwnComputer)) {
    return yield* new InvalidCluster({
      message: "Cluster runners need Linux, a dedicated runner port and LOFT_HOST=127.0.0.1",
    });
  }

  const url = yield* Config.Redacted("LOFT_DATABASE_URL");
  const directory = yield* Effect.provide(DataDirectory, DataDirectoryLive);
  const { dev, ino } = yield* (yield* FileSystem.FileSystem).stat(directory.path);
  const fence = `\0loft-owner-${dev}-${Option.getOrThrow(ino)}`;
  const path = `\0loft-${yield* (yield* SecureRandom.SecureRandom).uuidV4()}`;

  const active = Effect.gen(function* () {
    yield* Ingress.fence(fence);
    yield* serve({ path, exclusive: true });
    return yield* Effect.interrupt;
  }).pipe(
    Effect.scoped,
    Effect.retry({
      while: (error) => error._tag === "SocketServerError" && occupied(error.reason.cause),
      schedule: Schedule.spaced("250 millis"),
    }),
  );

  const start = yield* Effect.context<Effect.Services<typeof active>>();
  return yield* Ownership.run(
    runner.value,
    Effect.provideContext(active, start),
    (resolve) => Ingress.listen(host, port, resolve).pipe(Effect.andThen(Effect.never), Effect.scoped),
    path,
  ).pipe(Effect.provide(PgClient.layer(postgresOptions(url))));
}).pipe(
  Effect.provide(
    Layer.provideMerge(
      TelemetryLive,
      Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NodeRsaKeys.layer, NodeCertificates.layer),
    ),
  ),
  NodeRuntime.runMain({ teardown }),
);
