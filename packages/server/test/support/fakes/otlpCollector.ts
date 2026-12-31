import type { Signal } from "@loft/domain/Diagnostics";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { listenAt } from "../localServer.ts";
import { decodeWire, MESSAGES } from "./otlpWire.ts";

const Attribute = Schema.Struct({
  key: Schema.String,
  value: Schema.Struct({
    stringValue: Schema.optionalKey(Schema.String),
    boolValue: Schema.optionalKey(Schema.Boolean),
    intValue: Schema.optionalKey(Schema.Union([Schema.Finite, Schema.String])),
    doubleValue: Schema.optionalKey(Schema.Finite),
  }),
});
const Attributes = Schema.optionalKey(Schema.Array(Attribute));
const Resource = Schema.Struct({ attributes: Attributes });
const many = <S extends Schema.Top>(item: S) => Schema.optionalKey(Schema.Array(item));

const decodeLogs = Schema.decodeUnknownSync(
  Schema.Struct({
    resourceLogs: many(
      Schema.Struct({
        resource: Resource,
        scopeLogs: many(
          Schema.Struct({
            logRecords: many(
              Schema.Struct({
                severityText: Schema.String,
                body: Schema.Struct({ stringValue: Schema.String }),
                attributes: Attributes,
                traceId: Schema.optionalKey(Schema.String),
                spanId: Schema.optionalKey(Schema.String),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);
const decodeTraces = Schema.decodeUnknownSync(
  Schema.Struct({
    resourceSpans: many(
      Schema.Struct({
        resource: Resource,
        scopeSpans: many(
          Schema.Struct({
            spans: many(
              Schema.Struct({
                name: Schema.String,
                traceId: Schema.String,
                spanId: Schema.String,
                parentSpanId: Schema.optionalKey(Schema.String),
                attributes: Attributes,
                status: Schema.optionalKey(Schema.Struct({ code: Schema.optionalKey(Schema.Finite) })),
              }),
            ),
          }),
        ),
      }),
    ),
  }),
);
const Points = Schema.optionalKey(
  Schema.Struct({
    dataPoints: many(
      Schema.Struct({
        attributes: Attributes,
        asDouble: Schema.optionalKey(Schema.Finite),
        count: Schema.optionalKey(Schema.Union([Schema.String, Schema.Finite])),
      }),
    ),
  }),
);
const decodeMetrics = Schema.decodeUnknownSync(
  Schema.Struct({
    resourceMetrics: many(
      Schema.Struct({
        resource: Resource,
        scopeMetrics: many(
          Schema.Struct({
            metrics: many(Schema.Struct({ name: Schema.String, gauge: Points, sum: Points, histogram: Points })),
          }),
        ),
      }),
    ),
  }),
);
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const named = (attributes: typeof Attributes.Type = []): Record<string, string> =>
  Object.fromEntries(
    attributes.map(({ key, value }) => [
      key,
      String(value.stringValue ?? value.boolValue ?? value.intValue ?? value.doubleValue ?? ""),
    ]),
  );

const sourceOf = ({ attributes }: typeof Resource.Type) => {
  const { "service.name": service = "", "service.instance.id": instance = "" } = named(attributes);
  return { service, instance };
};

/**
 * A stand-in for an OpenTelemetry collector: takes OTLP over HTTP in both of its forms, and answers what it was given.
 * It refuses what does not decode, as a real one does. It listens until the scope closes.
 */
export const makeCollector = Effect.gen(function* () {
  const logs: Array<{
    service: string;
    instance: string;
    level: string;
    message: string;
    fields: Record<string, string>;
    traceId: string;
  }> = [];
  const spans: Array<{
    service: string;
    instance: string;
    name: string;
    traceId: string;
    spanId: string;
    parentSpanId: string;
    fields: Record<string, string>;
    isFailed: boolean;
  }> = [];
  const points: Array<{
    service: string;
    instance: string;
    name: string;
    fields: Record<string, string>;
    value: number;
  }> = [];
  const requests: Array<{ readonly path: string; readonly headers: Readonly<Record<string, string | undefined>> }> = [];
  const bodies: Array<string> = [];
  const problems: Array<string> = [];
  let mode: "takes" | "hangs" | { readonly sendsTo: string } = "takes";

  const read = (signal: Signal, type: string, bytes: Uint8Array) => {
    const message = type.startsWith("application/json")
      ? decodeJson(new TextDecoder().decode(bytes))
      : decodeWire(MESSAGES[signal], bytes);
    if (signal === "logs") {
      for (const { resource, scopeLogs = [] } of decodeLogs(message).resourceLogs ?? []) {
        for (const record of scopeLogs.flatMap(({ logRecords = [] }) => logRecords)) {
          logs.push({
            ...sourceOf(resource),
            level: record.severityText,
            message: record.body.stringValue,
            fields: named(record.attributes),
            traceId: record.traceId ?? "",
          });
        }
      }
    } else if (signal === "traces") {
      for (const { resource, scopeSpans = [] } of decodeTraces(message).resourceSpans ?? []) {
        for (const span of scopeSpans.flatMap(({ spans: own = [] }) => own)) {
          spans.push({
            ...sourceOf(resource),
            name: span.name,
            traceId: span.traceId,
            spanId: span.spanId,
            parentSpanId: span.parentSpanId ?? "",
            fields: named(span.attributes),
            isFailed: span.status?.code === 2,
          });
        }
      }
    } else {
      for (const { resource, scopeMetrics = [] } of decodeMetrics(message).resourceMetrics ?? []) {
        for (const { name, gauge, sum, histogram } of scopeMetrics.flatMap(({ metrics = [] }) => metrics)) {
          for (const point of (gauge ?? sum ?? histogram)?.dataPoints ?? []) {
            points.push({
              ...sourceOf(resource),
              name,
              fields: named(point.attributes),
              value: point.asDouble ?? Number(point.count ?? 0),
            });
          }
        }
      }
    }
  };

  const take = (signal: Signal) =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const bytes = new Uint8Array(yield* request.arrayBuffer);
      requests.push({ path: request.url, headers: request.headers });
      if (mode === "hangs") {
        return yield* Effect.never;
      }
      if (mode !== "takes") {
        return HttpServerResponse.empty({ status: 307, headers: { location: `${mode.sendsTo}${request.url}` } });
      }
      bodies.push(new TextDecoder("latin1").decode(bytes));
      const type = request.headers["content-type"] ?? "";
      return yield* Effect.try({ try: () => read(signal, type, bytes), catch: String }).pipe(
        Effect.match({
          onSuccess: () => HttpServerResponse.uint8Array(new Uint8Array(), { contentType: "application/x-protobuf" }),
          onFailure: (problem) => {
            problems.push(problem);
            return HttpServerResponse.empty({ status: 400 });
          },
        }),
      );
    });
  const routes = Layer.mergeAll(
    HttpRouter.add("POST", "/v1/logs", take("logs")),
    HttpRouter.add("POST", "/v1/traces", take("traces")),
    HttpRouter.add("POST", "/v1/metrics", take("metrics")),
  );
  const server = yield* Layer.build(
    HttpRouter.serve(routes, { disableLogger: true, disableListenLog: true }).pipe(Layer.provideMerge(listenAt(0))),
  );
  const { address } = Context.get(server, HttpServer.HttpServer);

  return {
    url: HttpServer.formatAddress(address),
    logs,
    spans,
    points,
    requests,
    problems,
    /** All that came, as text. What is in a protocol buffer can be found in it as it is. */
    everything: () => bodies.join("\n"),
    behave: (next: typeof mode) => {
      mode = next;
    },
  };
});
export type TestCollector = Effect.Success<typeof makeCollector>;
