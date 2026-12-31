import type { AppLog, AppReport, AppSpan, MeasureName } from "@loft/domain/Diagnostics";
import { TooManyReports } from "@loft/domain/Diagnostics";
import type { SessionId } from "@loft/domain/Auth";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Metric from "effect/Metric";
import * as RateLimiter from "effect/persistence/RateLimiter";

import { plain, plainFault } from "./logEntry.ts";
import type { LogEntry } from "./logEntry.ts";

/** So many reports of a session at once, and then one every two seconds. */
const LIMIT = { algorithm: "token-bucket", limit: 20, window: Duration.seconds(40) } as const;

/** What the app kept while there was no connection is taken so late. Other times are of a clock that is wrong. */
const OLDEST_MS = Duration.toMillis(Duration.days(1));

const MEASURES: Record<MeasureName, { readonly name: string; readonly description: string }> = {
  load: { name: "loft.web.load.duration", description: "How long the page took to load" },
  openThread: { name: "loft.web.thread_open.duration", description: "How long a thread took to show" },
  longTask: { name: "loft.web.long_task.duration", description: "How long the page did not react" },
  offline: { name: "loft.web.offline.duration", description: "How long there was no connection to the server" },
};
const BOUNDARIES = [50, 100, 200, 400, 800, 1500, 3000, 6000, 15_000, 60_000];

const timeWithin = (at: number, now: number): number => (at > now || at < now - OLDEST_MS ? now : at);

const entryOf = ({ at, level, message, times, request, plugin, fault }: AppLog, session: string, now: number) => {
  const entry: LogEntry = {
    at: timeWithin(at, now),
    level,
    from: "app",
    message: plain(message),
    fields: {
      session,
      ...(request === undefined ? {} : { request }),
      ...(plugin === undefined ? {} : { plugin }),
      ...(times === 1 ? {} : { times }),
    },
    ...(fault === undefined ? {} : { fault: plainFault(fault) }),
  };
  return entry;
};

/** Takes reports of the app. What is in them was decoded, so each has an end to its size already. */
export const makeAppReports = Effect.fn("makeAppReports")(function* (sinks: {
  readonly log: (entry: LogEntry) => void;
  readonly span: (span: AppSpan, at: number, session: string) => void;
  readonly metrics: Metric.MetricRegistry;
}) {
  const limiter = yield* RateLimiter.make;

  return Effect.fnUntraced(function* ({ logs, measures, spans, dropped }: AppReport, session: SessionId) {
    const now = yield* Clock.currentTimeMillis;
    yield* limiter
      .consume({ ...LIMIT, key: session })
      .pipe(
        Effect.catchTag("RateLimiterError", ({ reason }) =>
          reason._tag === "RateLimitExceeded"
            ? new TooManyReports({ seconds: Math.ceil(Duration.toSeconds(reason.retryAfter)) })
            : Effect.die(reason),
        ),
      );

    for (const log of logs) {
      sinks.log(entryOf(log, session, now));
    }
    if (dropped > 0) {
      sinks.log({
        at: now,
        level: "Warn",
        from: "app",
        message: "The app had more to say than it could keep",
        fields: { session, dropped },
      });
    }
    for (const span of spans) {
      sinks.span(span, timeWithin(span.at, now), session);
    }
    yield* Effect.forEach(measures, ({ name, milliseconds }) =>
      Metric.update(
        Metric.histogram(MEASURES[name].name, {
          description: MEASURES[name].description,
          attributes: { unit: "ms" },
          boundaries: BOUNDARIES,
        }),
        milliseconds,
      ),
    ).pipe(Effect.provideService(Metric.MetricRegistry, sinks.metrics));
  });
});
