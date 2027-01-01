import type { NotFound, Rejected } from "@loft/domain/error";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import type { Standing } from "@loft/plugin/server/Standing";
import type { PluginBelongings } from "@loft/plugin/server/Belongings";
import type { WantsOfPlugin } from "@loft/plugin/server/Wants";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { CommentId, ReportId, ProblemUpdate, Problem, ProblemId, ProblemLine, ProblemState } from "../Problem.ts";
import type { ProblemGone, WorkWith } from "../ProblemRpcs.ts";
import type { Amended, KeptProblem, KeptReport, NewReport, ProblemCall } from "./ProblemStore.ts";

/** Why something was not reported, in words for the agent. */
export class NotReported extends Schema.TaggedError<NotReported>()("NotReported", { message: Schema.String }) {}

/** The one who reports, and the zone that it works in: of others it hears nothing. */
export interface Reporter extends ProblemCall {
  readonly zoneId: ZoneId;
}

export interface Given extends Omit<NewReport, "id" | "signature" | keyof ProblemCall> {
  readonly title: string;
  /** What the agent was told a problem is called: see `shortOf`. */
  readonly sameAs: string | undefined;
}

/** What became of a report. */
export interface Reported {
  /** `again`: the thread has reported it before. `changed`: it has only added to that. */
  readonly as: "new" | "joined" | "again" | "changed";
  readonly problem: KeptProblem;
  readonly report: KeptReport;
  /** It was said to be done before. */
  readonly cameBack: boolean;
  /** Others that may be the same, for the agent to say so. */
  readonly likely: ReadonlyArray<KeptProblem>;
}

type Changed = Effect.Effect<void, ProblemGone | Rejected>;

export class Problems extends Context.Service<
  Problems,
  {
    readonly report: (by: Reporter, given: Given) => Effect.Effect<Reported, NotReported>;
    /** Changes a report of the same thread, or has it be of a problem that is there. */
    readonly amend: (
      by: Reporter,
      report: string,
      change: Omit<Amended, "severity"> & { readonly sameAs: string | undefined },
    ) => Effect.Effect<Reported, NotReported>;

    readonly list: Effect.Effect<ReadonlyArray<ProblemLine>>;
    /** Those of a zone with their reports, for an agent that works there. */
    readonly ofZone: (id: ZoneId) => Effect.Effect<ReadonlyArray<KeptProblem>>;
    readonly get: (id: ProblemId) => Effect.Effect<Problem, ProblemGone>;
    readonly update: (id: ProblemId, change: ProblemUpdate) => Changed;
    readonly comment: (
      id: ProblemId,
      text: string,
      author: { readonly by?: ThreadId; readonly newId?: string },
    ) => Changed;
    readonly editComment: (id: ProblemId, commentId: CommentId, text: string) => Changed;
    readonly deleteComment: (id: ProblemId, commentId: CommentId) => Changed;
    readonly deleteReport: (id: ProblemId, reportId: ReportId) => Changed;
    readonly deleteProblem: (id: ProblemId) => Changed;
    /** Has the threads go on that are blocked by it, and answers with how many they are. */
    readonly answer: (
      id: ProblemId,
      answered: {
        readonly state: ProblemState;
        readonly answer: string;
        /** The thread whose agent says so; the person without it. */
        readonly by?: ThreadId;
      },
    ) => Effect.Effect<number, ProblemGone | Rejected>;
    readonly join: (id: ProblemId, into: ProblemId) => Effect.Effect<void, ProblemGone | Rejected>;
    readonly begin: (begun: {
      readonly problemId: ProblemId;
      readonly text: string;
      readonly environmentIds: ReadonlyArray<EnvironmentId>;
      readonly work: WorkWith | null;
      readonly standing: Standing;
      readonly newId: string | undefined;
    }) => Effect.Effect<ThreadId, ProblemGone | NotFound | Rejected>;

    readonly wantsIn: WantsOfPlugin["of"];
    readonly ofProjects: PluginBelongings["of"];
  }
>()("@loft/plugin-problems/server/Problems") {}
