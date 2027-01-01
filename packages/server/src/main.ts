import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { NotAlone } from "@loft/database/migrating";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as NodeCertificates from "./adapters/NodeCertificates.ts";
import * as NodeRsaKeys from "./adapters/NodeRsaKeys.ts";
import * as NodeSharedPort from "./adapters/NodeSharedPort.ts";
import { AuthLive } from "./auth/AuthLive.ts";
import { clustered } from "./cluster/config.ts";
import { transport } from "./cluster/transport.ts";
import { DatabaseLive } from "./database/Database.ts";
import { served } from "./http/serving.ts";
import { atRest, patientStop } from "./patientStop.ts";
import { ServicesLive } from "./runtime.ts";
import { SecretsLive } from "./secrets/SecretsLive.ts";
import { DataDirectoryLive } from "./site/DataDirectoryLive.ts";
import { hearStops, isBeside, NOT_ALONE, tellLauncher, toGiveOver } from "./site/launching.ts";
import { isOnOwnComputer } from "./site/ownComputer.ts";
import { OwnTls } from "./secrets/OwnTls.ts";
import { writePin } from "./secrets/ownPin.ts";
import { serverPort, SiteLive } from "./site/SiteLive.ts";
import { TelemetryLive } from "./telemetry/TelemetryLive.ts";

/** A large file may be on its way for hours; whoever takes it notices if it stops. Node's own limit is five minutes. */
const http = NodeSharedPort.createServer({ requestTimeout: 0, headersTimeout: 60_000 });
/** So long those who still ask something have, once no agent is in the middle of a step. */
const LAST_ANSWERS = Duration.seconds(20);

class ClusterOnDesktop extends Schema.TaggedError<ClusterOnDesktop>()("ClusterOnDesktop", {}) {
  override get message() {
    return "LOFT_CLUSTER_PORT cannot be used with LOFT_SERVICE_DIR";
  }
}

/** Its cause is in the log already, as JSON where that is wanted, which what `runMain` writes would not be. */
class DidNotStart extends Schema.TaggedError<DidNotStart>()("DidNotStart", {
  /** Whether it only needs the server before it gone. */
  isNotAlone: Schema.Boolean,
  cause: Schema.Defect(),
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

const isNotAlone = Schema.is(NotAlone);

/** Once nobody has a connection any more over which a request could come. */
const answered = Effect.callback<void>((resume) => {
  http.onDone(() => {
    resume(Effect.void);
  });
});

/**
 * What is larger than a kilobyte is compressed, such as a page of a thread or a list. Each frame begins anew: `ws` sends
 * small ones as they are only then, and an answer that is being written is many of these.
 */
const COMPRESSED = { serverNoContextTakeover: true, threshold: 1024, zlibDeflateOptions: { level: 3 } };

/** What agents are at was waited for before that. A stream that somebody follows never ends by itself. */
const LAST_STREAMS = "2 seconds";

const ServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* serverPort;
    const host = yield* Config.String("LOFT_HOST").pipe(Config.withDefault("127.0.0.1"));
    const isClustered = yield* clustered;
    if (isClustered) {
      yield* Config.Redacted("LOFT_DATABASE_URL");
      if (yield* isOnOwnComputer) {
        return yield* new ClusterOnDesktop();
      }
    }
    return served().pipe(
      Layer.provide(
        NodeHttpServer.layer(() => http.server, {
          host,
          port,
          websocket: { perMessageDeflate: COMPRESSED },
          gracefulShutdownTimeout: LAST_STREAMS,
        }),
      ),
      Layer.provideMerge(ServicesLive()),
      Layer.provide(AuthLive()),
      Layer.provide(SiteLive),
      Layer.provide(isClustered ? Layer.fresh(transport) : Layer.empty),
      // Whoever stops asks it for other servers.
      Layer.provideMerge(DatabaseLive),
      Layer.provide(SecretsLive),
      Layer.provide(DataDirectoryLive),
    );
  }),
);

Effect.gen(function* () {
  yield* hearStops;
  // By itself it has nobody who would start it again.
  const startsLater = (yield* isBeside)
    ? (cause: Cause.Cause<unknown>) => isNotAlone(Cause.squash(cause))
    : () => false;
  // A span of the start alone: that of a layer goes on for as long as the layer.
  const services = yield* Layer.build(ServerLive).pipe(
    Effect.withSpan("server start"),
    Effect.catchCauseIf(
      (cause) => !Cause.hasInterruptsOnly(cause),
      (cause) => {
        const later = startsLater(cause);
        return Effect.andThen(
          later
            ? Effect.logInfo("Loft starts once the server before has ended")
            : Effect.logFatal("Loft did not start", cause),
          Effect.fail(new DidNotStart({ isNotAlone: later, cause })),
        );
      },
    ),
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
  const stop = Effect.flatMap(Effect.forkDetach(patientStop(exit)), Fiber.join).pipe(Effect.provideContext(services));
  const givenOver = Effect.gen(function* () {
    yield* toGiveOver;
    http.giveOver();
    yield* Effect.logInfo("Loft gives over to another version, and ends once no agent is in the middle of a step");
    yield* atRest(exit);
    yield* Effect.timeoutOption(answered, LAST_ANSWERS);
  }).pipe(Effect.provideContext(services));
  return yield* Effect.onInterrupt(givenOver, () => Effect.orDie(stop));
}).pipe(
  Effect.scoped,
  Effect.provide(
    Layer.provideMerge(
      TelemetryLive,
      Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NodeRsaKeys.layer, NodeCertificates.layer),
    ),
  ),
  NodeRuntime.runMain({ teardown }),
);
