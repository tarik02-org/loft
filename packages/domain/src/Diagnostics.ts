import * as Schema from "effect/Schema";

/** The name of a request, a plugin or an ID, and never a text. */
const Name = Schema.String.check(Schema.isPattern(/^[\w./:@-]{1,100}$/));
const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }));
/** Milliseconds since the epoch, as the browser's clock has them. */
const Time = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 8.64e15 }));
const Milliseconds = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 24 * 60 * 60 * 1000 }));

/** The most of each that is in one report. */
export const MOST_LOGS = 50;
export const MOST_MEASURES = 100;
export const MOST_SPANS = 100;
export const LONGEST_MESSAGE = 200;
export const LONGEST_FAULT = 4000;

/** Something that the app or a plugin's half in it logs. Its message is written in the code. */
export const AppLog = Schema.Struct({
  at: Time,
  level: Schema.Literals(["Info", "Warn", "Error"]),
  message: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_MESSAGE)),
  /** The same happened so often. */
  times: Count,
  /** What the app asked the server for. */
  request: Schema.optionalKey(Name),
  plugin: Schema.optionalKey(Name),
  /** What went wrong, with where it was and what made it fail. */
  fault: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(LONGEST_FAULT))),
});
export type AppLog = typeof AppLog.Type;

/**
 * - `load`: until the page was loaded, from when it was asked for.
 * - `openThread`: until a thread's messages are shown.
 * - `longTask`: the page did not react for so long.
 * - `offline`: there was no connection to the server.
 */
export const MeasureName = Schema.Literals(["load", "openThread", "longTask", "offline"]);
export type MeasureName = typeof MeasureName.Type;
export const Measure = Schema.Struct({ name: MeasureName, milliseconds: Milliseconds });
export type Measure = typeof Measure.Type;

/** What the app asked the server for, as the beginning of the trace that goes on there. */
export const AppSpan = Schema.Struct({
  traceId: Schema.String.check(Schema.isPattern(/^[\da-f]{32}$/)),
  spanId: Schema.String.check(Schema.isPattern(/^[\da-f]{16}$/)),
  request: Name,
  at: Time,
  milliseconds: Milliseconds,
  failed: Schema.Boolean,
});
export type AppSpan = typeof AppSpan.Type;

export const AppReport = Schema.Struct({
  logs: Schema.Array(AppLog).check(Schema.isMaxLength(MOST_LOGS)),
  measures: Schema.Array(Measure).check(Schema.isMaxLength(MOST_MEASURES)),
  spans: Schema.Array(AppSpan).check(Schema.isMaxLength(MOST_SPANS)),
  /** What there was no room for since the last report. */
  dropped: Count,
});
export type AppReport = typeof AppReport.Type;

/** Whether the server has a use for spans: they are many, and most servers send them nowhere. */
export const Wanted = Schema.Struct({ spans: Schema.Boolean });
export type Wanted = typeof Wanted.Type;

export class TooManyReports extends Schema.TaggedError<TooManyReports>()("TooManyReports", {
  seconds: Schema.Finite,
}) {
  override get message(): string {
    return `Too many reports. The next one is taken in ${this.seconds} seconds`;
  }
}

/** A warning or an error of late. */
export const Notice = Schema.Struct({
  id: Schema.String,
  /** The last time. */
  at: Schema.Finite,
  times: Schema.Finite,
  level: Schema.Literals(["Warn", "Error"]),
  from: Schema.Literals(["server", "app"]),
  message: Schema.String,
  fields: Schema.Record(Schema.String, Schema.String),
  fault: Schema.NullOr(Schema.String),
  traceId: Schema.NullOr(Schema.String),
});
export type Notice = typeof Notice.Type;

export const Signal = Schema.Literals(["logs", "traces", "metrics"]);
export type Signal = typeof Signal.Type;

export const SignalState = Schema.Struct({
  signal: Signal,
  /** Where it goes, without credentials or a query; nowhere without one. */
  to: Schema.NullOr(Schema.String),
  /** When the collector last took some. */
  sentAt: Schema.NullOr(Schema.Finite),
  /** Why the collector has not taken what was sent last. */
  problem: Schema.NullOr(Schema.String),
  /** How much was given up, as there is an end to what is kept. */
  dropped: Schema.Finite,
});
export type SignalState = typeof SignalState.Type;

export const Diagnostics = Schema.Struct({
  version: Schema.String,
  startedAt: Schema.Finite,
  /** The latest first. */
  notices: Schema.Array(Notice),
  signals: Schema.Array(SignalState),
  /** Why nothing is sent though somebody configured it. */
  misconfigured: Schema.NullOr(Schema.String),
});
export type Diagnostics = typeof Diagnostics.Type;
