import type { Diagnostics, AppReport } from "@loft/domain/Diagnostics";
import { Signal } from "@loft/domain/Diagnostics";
import type { SessionId } from "@loft/domain/Auth";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as ErrorReporter from "effect/ErrorReporter";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as LogLevel from "effect/LogLevel";
import * as Metric from "effect/Metric";
import * as RateLimiter from "effect/persistence/RateLimiter";
import * as Record from "effect/Record";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";

import { makeBoard } from "../changes/board.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { loftVersion } from "../site/version.ts";
import { makeAppReports } from "./appReports.ts";
import { makeCollector } from "./collector.ts";
import { makeExporters } from "./exporters.ts";
import { entryOf } from "./logEntry.ts";
import type { LogEntry } from "./logEntry.ts";
import { lineOf, logFormat } from "./logLine.ts";
import { makeNotices } from "./notices.ts";
import { otlpConfig } from "./otlpConfig.ts";
import type { OtlpConfig } from "./otlpConfig.ts";
import { spanOfApp } from "./spans.ts";
import { Telemetry } from "./Telemetry.ts";
import { makeTracer } from "./tracer.ts";

const LEVELS = { debug: "Debug", info: "Info", warn: "Warn", error: "Error" } as const;
const Level = Schema.Literals(["debug", "info", "warn", "error"]);

/** Whoever looks at the diagnostics hears of changes as often as that. */
const PAUSE = Duration.millis(500);

const NOWHERE: OtlpConfig = { targets: [], serviceName: "loft", attributes: {}, metricsEvery: Duration.minutes(1) };

/**
 * Takes the place of Effect's loggers and tracer in all that it is provided to. So it belongs around everything else,
 * and hears of how the rest ends.
 */
export const makeTelemetry = Effect.fn("makeTelemetry")(function* () {
  const version = yield* loftVersion;
  const line = lineOf(yield* logFormat);
  const level = LEVELS[yield* Config.schema(Level, "LOFT_LOG_LEVEL").pipe(Config.withDefault("info" as const))];
  const startedAt = yield* Clock.currentTimeMillis;

  const notices = makeNotices();
  const board = makeBoard<true>();
  const changed = () => {
    board.tellUnsafe(true);
  };
  const registries: Readonly<Record<"server" | "app", Metric.MetricRegistry>> = { server: new Map(), app: new Map() };

  const console = yield* Console.Console;
  /** Filled below: what goes wrong with the export is logged too, but it has to be there first. */
  let send: ((entry: LogEntry) => void) | undefined;
  const { hide } = yield* KnownSecrets;
  const hidden = ({ message, fields, fault, ...entry }: LogEntry): LogEntry => ({
    ...entry,
    message: hide(message),
    fields: Record.map(fields, (value) => (typeof value === "string" ? hide(value) : value)),
    ...(fault === undefined ? {} : { fault: hide(fault) }),
  });
  const say = (said: LogEntry) => {
    const entry = hidden(said);
    console.log(line(entry));
    if (notices.note(entry)) {
      changed();
    }
    send?.(entry);
  };
  const loggers = new Set([
    Logger.make((options) => {
      say(entryOf(options));
    }),
  ]);

  // Telemetry that is not set up right is no reason not to start.
  const { config, misconfigured } = yield* otlpConfig.pipe(
    Effect.map((found) => ({ config: found, misconfigured: null })),
    Effect.catchTag("Misconfigured", ({ message }) => Effect.succeed({ config: NOWHERE, misconfigured: message })),
  );
  const collector = yield* makeCollector({ targets: config.targets, changed }).pipe(
    Effect.provideService(Logger.CurrentLoggers, loggers),
  );
  const exporters = yield* makeExporters({ config, version, collector, metrics: registries }).pipe(
    Effect.provideService(Logger.CurrentLoggers, loggers),
  );
  send = exporters.log;

  const sendSpan = exporters.span;
  const tracer = makeTracer({
    hide,
    metrics: registries.server,
    send: (span) => {
      sendSpan?.("server", span);
    },
  });

  const report = yield* makeAppReports({
    log: (entry) => {
      if (LogLevel.isGreaterThanOrEqualTo(entry.level, level)) {
        say(entry);
      }
    },
    span: (span, at, session) => {
      sendSpan?.("app", spanOfApp(span, at, session));
    },
    metrics: registries.app,
  });

  const now = (): Diagnostics => ({
    version,
    startedAt,
    notices: notices.latest(),
    signals: Signal.literals.map(
      (signal) =>
        collector.states().find((state) => state.signal === signal) ?? {
          signal,
          to: null,
          sentAt: null,
          problem: null,
          dropped: 0,
        },
    ),
    misconfigured,
  });

  const diagnostics = Stream.unwrap(
    Effect.map(
      board.read<true>(() => true),
      ({ take }) =>
        Stream.concat(
          Stream.sync(now),
          Stream.fromEffectRepeat(Effect.map(Effect.andThen(Effect.sleep(PAUSE), take), now)),
        ),
    ),
  );

  const take = Effect.fn("Telemetry.take")((sent: AppReport, session: SessionId) =>
    Effect.as(report(sent, session), { spans: sendSpan !== undefined }),
  );

  const service = Telemetry.of({ diagnostics, take });

  if (misconfigured !== null) {
    yield* Effect.logError("Telemetry is not sent, as it is not configured right", {
      reason: misconfigured,
    }).pipe(Effect.provideService(Logger.CurrentLoggers, loggers));
  }

  return Context.make(Telemetry, service).pipe(
    Context.add(Logger.CurrentLoggers, loggers),
    Context.add(References.MinimumLogLevel, level),
    Context.add(Metric.MetricRegistry, registries.server),
    // Without a use for spans they stay Effect's own, whose IDs are in the logs all the same.
    Context.add(Tracer.Tracer, config.targets.length === 0 ? Tracer.nativeTracer : tracer),
    Context.add(HttpMiddleware.TracerDisabledWhen, ({ url }) => /^\/(?!api\/)|^\/api\/health(?:\?|$)/.test(url)),
    // Others have no use for our traces.
    Context.add(HttpClient.TracerPropagationEnabled, false),
    Context.add(ErrorReporter.CurrentErrorReporters, new Set([reporter])),
  );
});

/** What was wrong with the request itself, and that nobody waits for the answer, is no fault of Loft. */
const isFault = (cause: Cause.Cause<unknown>): boolean => {
  const answer = cause.reasons
    .filter(Cause.isDieReason)
    .map(({ defect }) => defect)
    .find(HttpServerResponse.isHttpServerResponse);
  return answer === undefined ? Cause.hasDies(cause) : answer.status >= 500;
};

/** What breaks while a request is answered: whoever asked is told only that the log says what. */
const reporter = ErrorReporter.make(({ cause, fiber }) => {
  Effect.runForkWith(fiber.context)(
    isFault(cause) ? Effect.logError("A request broke", cause) : Effect.logDebug("A request was refused", cause),
  );
});

export const TelemetryLive = Layer.effectContext(makeTelemetry()).pipe(
  Layer.provide([FetchHttpClient.layer, RateLimiter.layerStoreMemory]),
);
