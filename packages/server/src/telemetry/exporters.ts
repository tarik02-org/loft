import type { Signal } from "@loft/domain/Diagnostics";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Metric from "effect/Metric";
import * as OtlpExporter from "effect/observability/OtlpExporter";
import type { LogRecord } from "effect/observability/OtlpLogger";
import * as OtlpMetrics from "effect/observability/OtlpMetrics";
import * as OtlpResource from "effect/observability/OtlpResource";
import * as OtlpSerialization from "effect/observability/OtlpSerialization";
import type { OtlpSpan } from "effect/observability/OtlpTracer";

import type { Collector } from "./collector.ts";
import type { LogEntry } from "./logEntry.ts";
import type { OtlpConfig, Target } from "./otlpConfig.ts";

/** What waits to be sent has an end, and so has what is on its way: `AT_ONCE` batches. What comes above it is lost. */
const MOST_WAITING = 2048;
const BATCH = 512;
const AT_ONCE = 2;

/** How long the server waits at its end for the collector to take the last of it. */
const FAREWELL = Duration.seconds(2);

type From = LogEntry["from"];

const SEVERITY = { All: 0, Trace: 1, Debug: 5, Info: 9, Warn: 13, Error: 17, Fatal: 21, None: 0 } as const;

const recordOf = ({ at, level, message, fields, fault, trace }: LogEntry): LogRecord => {
  const time = String(BigInt(Math.round(at)) * 1_000_000n);
  return {
    timeUnixNano: time,
    observedTimeUnixNano: time,
    severityNumber: SEVERITY[level],
    severityText: level.toUpperCase(),
    body: { stringValue: message },
    attributes: OtlpResource.entriesToAttributes([
      ...Object.entries(fields),
      ...(fault === undefined
        ? []
        : ([
            ["exception.message", fault.split("\n", 1)[0] ?? ""],
            ["exception.stacktrace", fault],
          ] satisfies Array<[string, string]>)),
    ]),
    droppedAttributesCount: 0,
    ...trace,
  };
};

const SERIALIZATIONS = {
  "http/json": OtlpSerialization.layerJson,
  "http/protobuf": OtlpSerialization.layerProtobuf,
};

/** Those of the server and of the app, each with its own. */
const split = <A>(items: ReadonlyArray<{ readonly from: From; readonly item: A }>) =>
  (["server", "app"] as const).flatMap((from) => {
    const own = items.flatMap((one) => (one.from === from ? [one.item] : []));
    return own.length === 0 ? [] : [{ from, own }];
  });

/**
 * Sends logs, spans and metrics with Effect's exporters. They have the queue, the batches and the pause after a failure;
 * here is only what they are given. Their own logs are turned off, or a collector that is away would be told of that:
 * `collector.ts` says it once.
 */
export const makeExporters = Effect.fn("makeExporters")(function* (options: {
  readonly config: OtlpConfig;
  readonly version: string;
  readonly collector: Collector;
  readonly metrics: Record<From, Metric.MetricRegistry>;
}) {
  const { collector, config } = options;
  // Also in place of a configured one: during an update two processes have the same configuration.
  const instance = yield* (yield* SecureRandom.SecureRandom).uuidV4();
  const attributes = { ...config.attributes, "service.instance.id": instance };
  const services = {
    server: { serviceName: config.serviceName, serviceVersion: options.version, attributes },
    app: { serviceName: `${config.serviceName}-web`, serviceVersion: options.version, attributes },
  };
  const resources = { server: OtlpResource.make(services.server), app: OtlpResource.make(services.app) };
  const scope = { name: "loft", version: options.version };
  const flusher = yield* Effect.map(Layer.build(OtlpExporter.layerFlusher), Context.get(OtlpExporter.Flusher));

  const sending = <A, E, R>(target: Target, effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provide(SERIALIZATIONS[target.protocol]),
      Effect.provideService(HttpClient.HttpClient, collector.clientOf(target)),
      Effect.provideService(OtlpExporter.Flusher, flusher),
      // Read at each request. Wherever else a collector points to, nobody configured that.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(Logger.CurrentLoggers, new Set()),
    );
  const how = (target: Target) => ({
    url: target.url,
    headers: collector.headersOf(target),
    compression: target.compression,
    maxBatchSize: BATCH,
    maxQueueSize: MOST_WAITING,
    concurrency: AT_ONCE,
    onDrop: (count: number) => {
      collector.drop(target.signal, count);
    },
    shutdownTimeout: FAREWELL,
  });
  const targetOf = (signal: Signal) => config.targets.find((target) => target.signal === signal);

  const makeLogs = Effect.fnUntraced(function* (target: Target) {
    const serialization = yield* OtlpSerialization.OtlpSerialization;
    return yield* OtlpExporter.make({
      ...how(target),
      label: "logs",
      exportInterval: Duration.seconds(1),
      body: (items: Array<{ readonly from: From; readonly item: LogRecord }>) => [
        serialization.logs({
          resourceLogs: split(items).map(({ from, own }) => ({
            resource: resources[from],
            scopeLogs: [{ scope, logRecords: own }],
          })),
        }),
        Effect.void,
      ],
    });
  });
  const makeTraces = Effect.fnUntraced(function* (target: Target) {
    const serialization = yield* OtlpSerialization.OtlpSerialization;
    return yield* OtlpExporter.make({
      ...how(target),
      label: "traces",
      exportInterval: Duration.seconds(2),
      body: (items: Array<{ readonly from: From; readonly item: OtlpSpan }>) => [
        serialization.traces({
          resourceSpans: split(items).map(({ from, own }) => ({
            resource: resources[from],
            scopeSpans: [{ scope, spans: own }],
          })),
        }),
        Effect.void,
      ],
    });
  });

  const [logs, traces, metrics] = [targetOf("logs"), targetOf("traces"), targetOf("metrics")];
  const toLogs = logs === undefined ? undefined : yield* sending(logs, makeLogs(logs));
  const toTraces = traces === undefined ? undefined : yield* sending(traces, makeTraces(traces));
  if (metrics !== undefined) {
    yield* Effect.forEach(["server", "app"] as const, (from) =>
      sending(
        metrics,
        OtlpMetrics.make({
          ...how(metrics),
          exportInterval: config.metricsEvery,
          resource: services[from],
        }),
      ).pipe(Effect.provideService(Metric.MetricRegistry, options.metrics[from])),
    );
  }

  // The first to go: all signals have the same two seconds, and a collector that hangs takes no more than those.
  yield* Effect.addFinalizer(() => Effect.andThen(Effect.timeoutOption(flusher.flush, FAREWELL), collector.leave));

  return {
    log: (entry: LogEntry) => toLogs?.push({ from: entry.from, item: recordOf(entry) }),
    span: toTraces === undefined ? undefined : (from: From, item: OtlpSpan) => toTraces.push({ from, item }),
  };
});
