import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { CommentId, ProblemComment, ProblemId } from "../Problem.ts";
import { ProblemStore, withSeverity } from "./ProblemStore.ts";
import type { KeptProblem, KeptReport, ProblemRow } from "./ProblemStore.ts";

interface Row extends Omit<ProblemRow, "firstAt" | "lastAt" | "reports" | "comments"> {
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
  const comments = new Map<CommentId, { problemId: ProblemId; comment: ProblemComment }>();
  let reports: ReadonlyArray<ReportRow> = [];
  let count = 0;

  const change = (id: ProblemId, changed: (before: Row) => Partial<Row>) =>
    Effect.sync(() => {
      const before = problems.get(id);
      if (before !== undefined) {
        problems.set(id, { ...before, ...changed(before) });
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
                problem: withSeverity({
                  ...row,
                  comments: [...comments.values()].filter((one) => one.problemId === row.id).map((one) => one.comment),
                  firstAt: first.report.at,
                  lastAt: last.report.at,
                  reports: own.map(({ report }) => report),
                }),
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
          severity: null,
          links: [],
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
    update: (id, { addLink, removeLink, ...fields }) =>
      change(id, ({ links }) => {
        const next = new Set(links);
        if (addLink !== undefined) {
          next.add(addLink);
        }
        if (removeLink !== undefined) {
          next.delete(removeLink);
        }
        return { ...fields, links: [...next] };
      }),
    comment: (problemId, note) =>
      Effect.map(Clock.currentTimeMillis, (time) => {
        if (!comments.has(note.id)) {
          comments.set(note.id, { problemId, comment: { ...note, createdAt: time, updatedAt: time } });
        }
      }),
    editComment: (problemId, commentId, text) =>
      Effect.map(Clock.currentTimeMillis, (updatedAt) => {
        const row = comments.get(commentId);
        if (row?.problemId === problemId) {
          row.comment = { ...row.comment, text, updatedAt };
        }
      }),
    deleteComment: (id, commentId) =>
      Effect.sync(() => {
        if (comments.get(commentId)?.problemId === id) {
          comments.delete(commentId);
        }
      }),
    deleteReport: (id, reportId) =>
      Effect.sync(() => {
        reports = reports.filter((one) => one.problemId !== id || one.report.id !== reportId);
      }),
    deleteProblem: (id) =>
      Effect.sync(() => {
        problems.delete(id);
        for (const [key, row] of comments) {
          if (row.problemId === id) {
            comments.delete(key);
          }
        }
        reports = reports.filter((one) => one.problemId !== id);
      }),
    move: (id, into) =>
      Effect.sync(() => {
        const moved = reports.find((one) => one.report.id === id);
        const from = moved === undefined ? undefined : problems.get(moved.problemId);
        const to = problems.get(into);
        if (from === undefined || to === undefined) {
          return;
        }
        reports = reports.map((one) => (one.report.id === id ? { ...one, problemId: into } : one));
        if (!reports.some((one) => one.problemId === from.id)) {
          problems.set(into, {
            ...to,
            links: [...new Set([...to.links, ...from.links])],
          });
          for (const row of comments.values()) {
            if (row.problemId === from.id) {
              row.problemId = into;
            }
          }
          problems.delete(from.id);
        }
      }),
    answer: (id, answered) => change(id, () => answered),
    want: (id, wanted) => change(id, () => ({ wanted })),
    wantsIn: (id) =>
      Effect.sync(() =>
        kept().flatMap(({ wanted, reports: own }) =>
          wanted !== null && own.some((one) => one.id === wanted.by && one.threadId === id) ? [wanted] : [],
        ),
      ),
    begun: (id, workThreadId, begunAs) => change(id, () => ({ workThreadId, begunAs })),
    begunBy: (newId) =>
      Effect.sync(() => [...problems.values()].find(({ begunAs }) => begunAs === newId)?.workThreadId ?? undefined),
  };
});
