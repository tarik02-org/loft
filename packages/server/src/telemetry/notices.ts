import type { Notice } from "@loft/domain/Diagnostics";

import type { LogEntry } from "./logEntry.ts";

const MOST_NOTICES = 200;

const isBad = (level: LogEntry["level"]) => level === "Warn" || level === "Error" || level === "Fatal";

/** The warnings and errors of late. The same again only counts, so one that repeats does not push out the others. */
export const makeNotices = () => {
  const kept = new Map<string, Notice>();
  let count = 0;
  return {
    /** Whether it is one of those. */
    note: ({ at, level, from, message, fields, fault, trace }: LogEntry): boolean => {
      if (!isBad(level)) {
        return false;
      }
      const key = [
        from,
        level,
        message,
        fault?.split("\n", 1)[0],
        fields["request"],
        fields["plugin"],
        fields["threadId"],
      ].join("\n");
      const before = kept.get(key);
      kept.delete(key);
      count += 1;
      const times = typeof fields["times"] === "number" ? fields["times"] : 1;
      kept.set(key, {
        id: before?.id ?? String(count),
        at,
        times: (before?.times ?? 0) + times,
        level: level === "Warn" ? "Warn" : "Error",
        from,
        message,
        fields: Object.fromEntries(
          Object.entries(fields).flatMap(([name, value]) => (name === "times" ? [] : [[name, String(value)]])),
        ),
        fault: fault ?? null,
        traceId: trace?.traceId ?? null,
      });
      const [oldest] = kept.keys();
      if (kept.size > MOST_NOTICES && oldest !== undefined) {
        kept.delete(oldest);
      }
      return true;
    },
    latest: (): ReadonlyArray<Notice> => [...kept.values()].toReversed(),
  };
};
