import { Signal } from "@loft/domain/Diagnostics";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Config from "effect/Config";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

/** What a variable of `OTEL_*` says cannot be done. Its value may be a secret, so only its name is told. */
export class Misconfigured extends Schema.TaggedError<Misconfigured>()("Misconfigured", {
  variable: Schema.String,
  wants: Schema.String,
}) {
  override get message(): string {
    return `${this.variable} must be ${this.wants}`;
  }
}

/** Where one signal goes, and how. */
export interface Target {
  readonly signal: Signal;
  readonly url: string;
  /** The same as people may see it: a path can have a key in it. */
  readonly shown: string;
  readonly headers: Redacted.Redacted<Readonly<Record<string, string>>>;
  readonly protocol: "http/protobuf" | "http/json";
  readonly compression: "gzip" | "none";
  readonly timeout: Duration.Duration;
}

export interface OtlpConfig {
  readonly targets: ReadonlyArray<Target>;
  readonly serviceName: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly metricsEvery: Duration.Duration;
}

/** An empty variable counts as none, as OpenTelemetry has it. */
const text = (variable: string) =>
  Config.option(Config.String(variable)).pipe(
    Effect.map(Option.filter((value) => value.trim() !== "")),
    Effect.catchTag("ConfigError", () => new Misconfigured({ variable, wants: "a text" })),
  );

/** As a schema has it, with the variable's name when it is not so. */
const read = <A>(schema: Schema.Codec<A, string>, wants: string) => {
  const decode = Schema.decodeEffect(schema);
  return Effect.fnUntraced(function* (variable: string) {
    const value = yield* text(variable);
    return yield* Option.isNone(value)
      ? Effect.succeedNone
      : Effect.asSome(
          Effect.catchTag(decode(value.value.trim()), "SchemaError", () => new Misconfigured({ variable, wants })),
        );
  });
};

const Address = Schema.String.check(
  Schema.makeFilter((address: string) => /^https?:\/\//.test(address) && URL.canParse(address)),
);
const Milliseconds = Schema.FiniteFromString.check(Schema.isGreaterThan(0));

const address = read(Address, "an address with http or https");
const milliseconds = read(Milliseconds, "a number of milliseconds");
const protocol = read(Schema.Literals(["http/protobuf", "http/json"]), "http/protobuf or http/json");
const compression = read(Schema.Literals(["gzip", "none"]), "gzip or none");
const isTrue = read(Schema.Literals(["true", "false"]), "true or false");

/** `api-key=secret,x-scope=a%20b` */
const pairs = Effect.fnUntraced(function* (variable: string) {
  const value = yield* text(variable);
  if (Option.isNone(value)) {
    return Option.none<Readonly<Record<string, string>>>();
  }
  const found: Record<string, string> = {};
  for (const pair of value.value.split(",").filter((part) => part.trim() !== "")) {
    const at = pair.indexOf("=");
    const name = pair.slice(0, Math.max(at, 0)).trim();
    const encoded = pair.slice(at + 1).trim();
    if (!/^[\w!#$%&'*+.^`|~-]+$/.test(name) || /%(?![\da-f]{2})/i.test(encoded)) {
      return yield* new Misconfigured({ variable, wants: "a list such as name=value,other=value" });
    }
    found[name] = yield* Effect.catchTag(
      Effect.fromOption(PercentCode.decode(encoded)),
      "NoSuchElementError",
      () => new Misconfigured({ variable, wants: "a list such as name=value,other=value" }),
    );
  }
  return Option.some<Readonly<Record<string, string>>>(found);
});

/** What is said for one signal counts before what is said for all. */
const ofSignal = Effect.fnUntraced(function* <A>(
  signal: Signal,
  name: string,
  look: (variable: string) => Effect.Effect<Option.Option<A>, Misconfigured>,
) {
  const own = yield* look(`OTEL_EXPORTER_OTLP_${signal.toUpperCase()}_${name}`);
  return Option.isSome(own) ? own : yield* look(`OTEL_EXPORTER_OTLP_${name}`);
});

const targetOf = Effect.fnUntraced(function* (signal: Signal) {
  const exporter = yield* text(`OTEL_${signal.toUpperCase()}_EXPORTER`);
  if (Option.isSome(exporter) && !exporter.value.split(",").some((one) => one.trim() === "otlp")) {
    return undefined;
  }
  const own = yield* address(`OTEL_EXPORTER_OTLP_${signal.toUpperCase()}_ENDPOINT`);
  const base = yield* address("OTEL_EXPORTER_OTLP_ENDPOINT");
  const url = Option.isSome(own)
    ? new URL(own.value)
    : Option.getOrUndefined(
        Option.map(base, (found) => {
          const whole = new URL(found);
          whole.pathname = `${whole.pathname.replace(/\/$/, "")}/v1/${signal}`;
          return whole;
        }),
      );
  if (url === undefined) {
    return undefined;
  }
  const target: Target = {
    signal,
    url: url.href,
    shown: url.origin,
    headers: Redacted.make(Option.getOrElse(yield* ofSignal(signal, "HEADERS", pairs), () => Record.empty())),
    protocol: Option.getOrElse(yield* ofSignal(signal, "PROTOCOL", protocol), () => "http/protobuf" as const),
    compression: Option.getOrElse(yield* ofSignal(signal, "COMPRESSION", compression), () => "none" as const),
    timeout: Duration.millis(Option.getOrElse(yield* ofSignal(signal, "TIMEOUT", milliseconds), () => 10_000)),
  };
  return target;
});

/** What the standard variables of OpenTelemetry say. Without an endpoint there is no target. */
export const otlpConfig = Effect.gen(function* () {
  const isOff = Option.contains(yield* isTrue("OTEL_SDK_DISABLED"), "true");
  const targets = isOff ? [] : yield* Effect.forEach(Signal.literals, targetOf);
  const attributes = Option.getOrElse(
    yield* pairs("OTEL_RESOURCE_ATTRIBUTES"),
    (): Readonly<Record<string, string>> => ({}),
  );
  const config: OtlpConfig = {
    attributes,
    targets: targets.flatMap((target) => target ?? []),
    serviceName: Option.getOrElse(yield* text("OTEL_SERVICE_NAME"), () => attributes["service.name"] ?? "loft"),
    metricsEvery: Duration.millis(Option.getOrElse(yield* milliseconds("OTEL_METRIC_EXPORT_INTERVAL"), () => 60_000)),
  };
  return config;
});
