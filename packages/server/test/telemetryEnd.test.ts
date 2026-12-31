import { SessionId } from "@loft/domain/Auth";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as TestClock from "effect/testing/TestClock";

import { Telemetry } from "../src/telemetry/Telemetry.ts";
import { TelemetryLive } from "../src/telemetry/TelemetryLive.ts";
import { makeCollector } from "./support/fakes/otlpCollector.ts";

/** What there is of it in a server, with nothing around it. */
const telemetryTo = (url: string, more?: Readonly<Record<string, string>>) =>
  TelemetryLive.pipe(
    Layer.provide(NodeCrypto.layerSecureRandom),
    Layer.provide(Layer.succeed(Console.Console, { ...globalThis.console, log: () => undefined })),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ OTEL_EXPORTER_OTLP_ENDPOINT: url, ...more }))),
  );

const lastWord = (url: string, more?: Readonly<Record<string, string>>) =>
  Effect.logInfo("The last word").pipe(Effect.withSpan("the last thing"), Effect.provide(telemetryTo(url, more)));

// The clock stands still, so this comes to its end only if nothing waits for time to go by.
it.effect("stops as soon as the collector has the last of it", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    yield* lastWord(collector.url);
    expect(collector.logs.map(({ message }) => message)).toEqual(["The last word"]);
    expect(collector.spans.map(({ name }) => name)).toEqual(["the last thing"]);
    expect(new Set(collector.requests.map(({ path }) => path))).toContain("/v1/metrics");
  }),
);

it.effect("waits two seconds for one that hangs, however long that may take otherwise", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    collector.behave("hangs");
    const stopping = yield* Effect.forkScoped(lastWord(collector.url, { OTEL_EXPORTER_OTLP_TIMEOUT: "60000" }));
    yield* Effect.sync(() => collector.requests.length).pipe(waitUntil("all to be sent", (count) => count >= 4));
    expect(stopping.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust("2 seconds");
    yield* Fiber.join(stopping);
  }),
);

it.effect("tells two servers apart in all they send, though both are given the same instance", () =>
  Effect.gen(function* () {
    const collector = yield* makeCollector;
    const server = Effect.gen(function* () {
      const telemetry = yield* Telemetry;
      yield* Effect.logInfo("A boat came").pipe(Effect.withSpan("mooring"));
      yield* Metric.update(Metric.counter("boats"), 1);
      const span = { traceId: "0af7651916cd43dd8448eb211c80319c", spanId: "b7ad6b7169203331", request: "threads.list" };
      yield* telemetry.take(
        {
          logs: [{ at: 0, level: "Info", message: "A boat was seen", times: 1 }],
          measures: [{ name: "load", milliseconds: 420 }],
          spans: [{ ...span, at: 0, milliseconds: 12, failed: false }],
          dropped: 0,
        },
        SessionId.make("harbor"),
      );
    }).pipe(Effect.provide(telemetryTo(collector.url, { OTEL_RESOURCE_ATTRIBUTES: "service.instance.id=pod" })));
    yield* Effect.all([server, server], { concurrency: 2 });

    const instances = ["loft", "loft-web"].flatMap((service) =>
      [collector.logs, collector.spans, collector.points].map(
        (sent) => new Set(sent.filter((one) => one.service === service).map(({ instance }) => instance)),
      ),
    );
    const both = new Set(collector.points.map(({ instance }) => instance));
    expect(both.size).toBe(2);
    expect(instances).toEqual(instances.map(() => both));
  }),
);
