import { expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { makeCollector } from "./collector.ts";
import type { Target } from "./otlpConfig.ts";

const TARGET: Target = {
  signal: "logs",
  url: "https://otlp.example/v1/logs",
  shown: "https://otlp.example/v1/logs",
  headers: Redacted.make({}),
  protocol: "http/json",
  compression: "none",
  timeout: Duration.seconds(1),
};

it.effect("says with which status telemetry was refused, until it is taken again", () => {
  let status = 200;
  const http = HttpClient.make((request) =>
    Effect.sync(() => HttpClientResponse.fromWeb(request, new Response("{}", { status }))),
  );
  return Effect.gen(function* () {
    const collector = yield* makeCollector({ targets: [TARGET], changed: () => undefined });
    const sentWith = Effect.fnUntraced(function* (now: number) {
      status = now;
      const answer = yield* collector.clientOf(TARGET).post(TARGET.url);
      expect(answer.status).toBe(now);
      return collector.states()[0]?.problem;
    });
    expect(yield* sentWith(200)).toBeNull();
    expect(yield* sentWith(503)).toBe("HTTP 503");
    expect(yield* sentWith(202)).toBeNull();
    expect(yield* sentWith(400)).toBe("HTTP 400");
  }).pipe(Effect.provideService(HttpClient.HttpClient, http));
});
