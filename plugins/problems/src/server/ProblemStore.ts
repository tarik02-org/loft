import type { Stored } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { KeptInZone } from "@loft/plugin/server/Belongings";
import type { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { Problem, Report, ReportId, Severity, worstOf } from "../Problem.ts";
import type { CommentId, ProblemComment, ProblemId, ProblemUpdate } from "../Problem.ts";

export const KeptReport = Schema.Struct({ ...Report.fields, signature: Schema.NullOr(Schema.String) });
export type KeptReport = typeof KeptReport.Type;

/** Which report the person is notified of, and since when: in milliseconds since the epoch. */
export const Wanted = Schema.Struct({ by: ReportId, since: Schema.Finite });
export type Wanted = typeof Wanted.Type;

const { waiting: _waiting, ...problem } = Problem.fields;
/** There is always a report. */
export const KeptProblem = Schema.Struct({
  ...problem,
  reports: Schema.Array(KeptReport),
  wanted: Schema.NullOr(Wanted),
});
export type KeptProblem = typeof KeptProblem.Type;

export const ProblemRow = Schema.Struct({ ...KeptProblem.fields, severity: Schema.NullOr(Severity) });
export type ProblemRow = typeof ProblemRow.Type;

export const withSeverity = (row: ProblemRow): KeptProblem => ({
  ...row,
  severity: row.severity ?? worstOf(row.reports.map(({ severity }) => severity)),
});

export interface ProblemCall {
  readonly threadId: ThreadId;
  readonly callId: CallId;
}

export type NewComment = Omit<ProblemComment, "createdAt" | "updatedAt">;

export type NewReport = Omit<KeptReport, "at" | "threadId"> & ProblemCall;

/** What an agent adds to a report later. What is left out stays. */
export type Amended = Partial<Pick<Report, "severity" | "instead" | "wouldHelp">>;

/** The tables `problems`, `reports` and `comments`. */
export class ProblemStore extends Context.Service<
  ProblemStore,
  {
    /** Those of a zone, or without one of all, the one that was reported last first. */
    readonly all: (zoneId?: ZoneId) => Stored<ReadonlyArray<KeptProblem>>;
    readonly get: (id: ProblemId) => Stored<KeptProblem | undefined>;
    /** Until the end of the transaction, nobody else changes any. */
    readonly alone: Stored<void>;
    /** The report that a call has made. */
    readonly madeBy: (call: ProblemCall) => Stored<ReportId | undefined>;
    /** How many a thread has made since a time, in milliseconds since the epoch. */
    readonly countSince: (id: ThreadId, since: number) => Stored<number>;

    /** How many reports are of threads of these projects, in each zone. */
    readonly ofProjects: (ids: ReadonlyArray<ProjectId>) => Stored<ReadonlyArray<KeptInZone>>;

    /** An open one, which has to get its first report in the same transaction. */
    readonly open: (one: Pick<KeptProblem, "id" | "zoneId" | "title">) => Stored<void>;
    readonly add: (id: ProblemId, report: NewReport) => Stored<void>;
    readonly amend: (id: ReportId, amended: Amended) => Stored<void>;
    readonly update: (id: ProblemId, change: ProblemUpdate) => Stored<void>;
    readonly comment: (id: ProblemId, comment: NewComment) => Stored<void>;
    readonly editComment: (id: ProblemId, commentId: CommentId, text: string) => Stored<void>;
    readonly deleteComment: (id: ProblemId, commentId: CommentId) => Stored<void>;
    readonly deleteReport: (id: ProblemId, reportId: ReportId) => Stored<void>;
    readonly deleteProblem: (id: ProblemId) => Stored<void>;
    /** The last report takes the comments and links with it. */
    readonly move: (id: ReportId, into: ProblemId) => Stored<void>;
    readonly answer: (id: ProblemId, answered: Pick<KeptProblem, "state" | "answer" | "isByAgent">) => Stored<void>;

    readonly want: (id: ProblemId, wanted: Wanted | null) => Stored<void>;
    /** Those whose report is of this thread. */
    readonly wantsIn: (id: ThreadId) => Stored<ReadonlyArray<Wanted>>;

    readonly begun: (id: ProblemId, threadId: ThreadId, newId: string | undefined) => Stored<void>;
    readonly begunBy: (newId: string) => Stored<ThreadId | undefined>;
  }
>()("@loft/plugin-problems/server/ProblemStore") {}
