import { LONGEST_MESSAGE, MOST_LOGS, MOST_MEASURES, MOST_SPANS } from "@loft/domain/Diagnostics";
import type { AppLog, AppReport, AppSpan, Measure } from "@loft/domain/Diagnostics";
import * as Excerpt from "@loft/utils/Excerpt";

/** Without a connection so much is kept. */
const KEPT_LOGS = 100;
const KEPT_MEASURES = 200;
const KEPT_SPANS = 200;
/** As many times as the server takes to be possible. */
const MOST_TIMES = 1_000_000;

const keyOf = ({ level, message, request, plugin, fault }: AppLog): string =>
  [level, message, request, plugin, fault].join("\n");

/** What the app has to tell the server, until that takes it. It has an end: what breaks over and over is only counted. */
export const makeOutbox = () => {
  const logs = new Map<string, AppLog>();
  let measures: ReadonlyArray<Measure> = [];
  let spans: ReadonlyArray<AppSpan> = [];
  let dropped = 0;
  let wantsSpans = false;

  const log = (added: AppLog) => {
    const entry = { ...added, message: Excerpt.clip(added.message, LONGEST_MESSAGE) };
    const key = keyOf(entry);
    const before = logs.get(key);
    if (before === undefined && logs.size >= KEPT_LOGS) {
      // The first ones tell most: others often follow from them.
      dropped = Math.min(dropped + entry.times, MOST_TIMES);
      return;
    }
    logs.set(key, {
      ...entry,
      at: Math.max(before?.at ?? 0, entry.at),
      times: Math.min((before?.times ?? 0) + entry.times, MOST_TIMES),
    });
  };

  return {
    log,
    measure: (measure: Measure) => {
      measures = [...measures, measure].slice(-KEPT_MEASURES);
    },
    span: (span: AppSpan) => {
      if (wantsSpans) {
        spans = [...spans, span].slice(-KEPT_SPANS);
      }
    },
    /** As the server said last. */
    want: (isWanted: boolean) => {
      wantsSpans = isWanted;
    },
    /** The next to send, which is not here any more; nothing if there is nothing to say. */
    take: (): AppReport | undefined => {
      if (logs.size === 0 && measures.length === 0 && spans.length === 0 && dropped === 0) {
        return undefined;
      }
      const taken = [...logs].slice(0, MOST_LOGS);
      for (const [key] of taken) {
        logs.delete(key);
      }
      const report = {
        logs: taken.map(([, entry]) => entry),
        measures: measures.slice(0, MOST_MEASURES),
        spans: spans.slice(0, MOST_SPANS),
        dropped,
      };
      measures = measures.slice(MOST_MEASURES);
      spans = spans.slice(MOST_SPANS);
      dropped = 0;
      return report;
    },
    /** It was not taken. */
    putBack: (report: AppReport) => {
      const later = [...logs.values()];
      logs.clear();
      dropped = Math.min(dropped + report.dropped, MOST_TIMES);
      for (const entry of [...report.logs, ...later]) {
        log(entry);
      }
      measures = [...report.measures, ...measures].slice(-KEPT_MEASURES);
      spans = [...report.spans, ...spans].slice(-KEPT_SPANS);
    },
  };
};

export const outbox = makeOutbox();
