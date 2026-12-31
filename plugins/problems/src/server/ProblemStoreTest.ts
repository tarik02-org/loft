import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { ProblemId, ProblemState } from "../Problem.ts";
import { ProblemStore } from "./ProblemStore.ts";
import type { KeptProblem, KeptReport, Wanted } from "./ProblemStore.ts";

interface Row {
  readonly id: ProblemId;
  readonly zoneId: ZoneId;
  readonly title: string;
  readonly state: ProblemState;
  readonly answer: string | null;
  readonly isByAgent: boolean;
  readonly wanted: Wanted | null;
  readonly workThreadId: ThreadId | null;
  readonly begunAs: string | undefined;
}
interface ReportRow {
  readonly problemId: ProblemId;
  readonly callId: string;
  /** The order in which they came, as a test's clock stands still. */
  readonly nth: number;
  readonly report: KeptReport;
}

/** `ProblemStore` in memory. */
export const ProblemStoreTest = Layer.sync(ProblemStore, () => {
  const problems = new Map<ProblemId, Row>();
  let reports: ReadonlyArray<ReportRow> = [];
  let count = 0;

  const change = (id: ProblemId, changed: Partial<Row>) =>
    Effect.sync(() => {
      const before = problems.get(id);
      if (before !== undefined) {
        problems.set(id, { ...before, ...changed });
      }
    });
  const kept = (): ReadonlyArray<KeptProblem> =>
    [...problems.values()]
      .flatMap(({ begunAs: _begunAs, ...row }) => {
        const own = reports.filter(({ problemId }) => problemId === row.id);
        const [first, last] = [own.at(0), own.at(-1)];
        return first === undefined || last === undefined
          ? []
          : [
              {
                nth: last.nth,
                problem: {
                  ...row,
                  firstAt: first.report.at,
                  lastAt: last.report.at,
                  reports: own.map(({ report }) => report),
                },
              },
            ];
      })
      .toSorted((one, other) => other.nth - one.nth)
      .map(({ problem }) => problem);

  return {
    all: (zoneId) => Effect.sync(() => kept().filter((one) => zoneId === undefined || one.zoneId === zoneId)),
    get: (id) => Effect.sync(() => kept().find((one) => one.id === id)),
    alone: Effect.void,
    madeBy: ({ threadId, callId }) =>
      Effect.sync(() => reports.find((one) => one.report.threadId === threadId && one.callId === callId)?.report.id),
    countSince: (id, since) =>
      Effect.sync(() => reports.filter(({ report }) => report.threadId === id && report.at >= since).length),
    ofProjects: (ids) =>
      Effect.sync(() =>
        ids.flatMap((projectId) =>
          [...Map.groupBy(kept(), ({ zoneId }) => zoneId)].flatMap(([zoneId, all]) => {
            const own = all.flatMap((one) => one.reports).filter((report) => report.projectId === projectId);
            return own.length === 0 ? [] : [{ projectId, zoneId, count: own.length }];
          }),
        ),
      ),
    open: ({ id, zoneId, title }) =>
      Effect.sync(() => {
        problems.set(id, {
          id,
          zoneId,
          title,
          state: "open",
          answer: null,
          isByAgent: false,
          wanted: null,
          workThreadId: null,
          begunAs: undefined,
        });
      }),
    add: (problemId, { callId, ...report }) =>
      Effect.map(Clock.currentTimeMillis, (at) => {
        count += 1;
        reports = [...reports, { problemId, callId, nth: count, report: { ...report, at } }];
      }),
    amend: (id, { severity, instead, wouldHelp }) =>
      Effect.sync(() => {
        reports = reports.map((one) =>
          one.report.id === id
            ? {
                ...one,
                report: {
                  ...one.report,
                  severity: severity ?? one.report.severity,
                  instead: instead ?? one.report.instead,
                  wouldHelp: wouldHelp ?? one.report.wouldHelp,
                },
              }
            : one,
        );
      }),
    move: (id, into) =>
      Effect.sync(() => {
        reports = reports.map((one) => (one.report.id === id ? { ...one, problemId: into } : one));
        for (const problemId of problems.keys()) {
          if (!reports.some((one) => one.problemId === problemId)) {
            problems.delete(problemId);
          }
        }
      }),
    answer: (id, answered) => change(id, answered),
    want: (id, wanted) => change(id, { wanted }),
    wantsIn: (id) =>
      Effect.sync(() =>
        kept().flatMap(({ wanted, reports: own }) =>
          wanted !== null && own.some((one) => one.id === wanted.by && one.threadId === id) ? [wanted] : [],
        ),
      ),
    begun: (id, workThreadId, begunAs) => change(id, { workThreadId, begunAs }),
    begunBy: (newId) =>
      Effect.sync(() => [...problems.values()].find(({ begunAs }) => begunAs === newId)?.workThreadId ?? undefined),
  };
});
