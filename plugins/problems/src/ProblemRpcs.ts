import { EnvironmentId } from "@loft/domain/Environment";
import { made } from "@loft/domain/newId";
import { NotFound, Rejected } from "@loft/domain/error";
import { Effort } from "@loft/domain/Model";
import { Chosen } from "@loft/domain/Profile";
import type { SentAgain } from "@loft/domain/sentAgain";
import { ThreadId } from "@loft/domain/Thread";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { LONGEST_ANSWER, LONGEST_TEXT, Problem, ProblemId, ProblemLine, ProblemState } from "./Problem.ts";

/** It is no longer there: it was put together with another one, or its zone is gone. */
export class ProblemGone extends Schema.TaggedError<ProblemGone>()("ProblemGone", { id: Schema.String }) {
  override get message(): string {
    return "This problem is no longer there";
  }
}

/** The model of the agent that works on one, and how much it thinks. */
export const WorkWith = Schema.Struct({ model: Chosen, effort: Schema.NullOr(Effort) });
export type WorkWith = typeof WorkWith.Type;

/** What the person does with problems. Agents have a tool for them, and see only those of their zone. */
export class ProblemRpcs extends RpcGroup.make(
  /** The one that was reported last first. */
  Rpc.make("list", { success: Schema.Array(ProblemLine) }),
  Rpc.make("get", { payload: { problemId: ProblemId }, success: Problem, error: ProblemGone }),
  /** Answers with how many threads were told. */
  Rpc.make("answer", {
    payload: {
      problemId: ProblemId,
      state: ProblemState,
      answer: Schema.String.check(Schema.isMaxLength(LONGEST_ANSWER)),
    },
    success: Schema.Int,
    error: Schema.Union([ProblemGone, Rejected]),
  }),
  /** Has all reports of one be of another one of the same zone. */
  Rpc.make("join", {
    payload: { problemId: ProblemId, into: ProblemId },
    error: Schema.Union([ProblemGone, Rejected]),
  }),
  /** Begins a project of its own that works on it. The text is the person's, and the reports go along as data. */
  Rpc.make("begin", {
    payload: {
      ...made,
      problemId: ProblemId,
      text: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_TEXT)),
      environmentIds: Schema.Array(EnvironmentId),
      work: Schema.NullOr(WorkWith),
    },
    success: ThreadId,
    error: Schema.Union([ProblemGone, NotFound, Rejected]),
  }),
) {}

/** What it means to send one a second time. */
export const SENT_AGAIN = {
  list: "read",
  get: "read",
  // Threads hear of the same answer once.
  answer: "same",
  join: "gone",
  begin: "once",
} as const satisfies Record<string, SentAgain>;
