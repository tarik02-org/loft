import { EngineId } from "@loft/domain/Engine";
import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { Fragment } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { makeItemKind } from "@loft/plugin/ItemKind";
import * as Schema from "effect/Schema";

export const PROBLEMS = PluginId.make("problems");

export const ProblemId = Schema.String.pipe(Schema.brand("ProblemId"));
export type ProblemId = typeof ProblemId.Type;
export const ReportId = Schema.String.pipe(Schema.brand("ReportId"));
export type ReportId = typeof ReportId.Type;

/** How bad it is for an agent: `idea` hinders nothing. */
export const Severity = Schema.Literals(["blocked", "slowed", "idea"]);
export type Severity = typeof Severity.Type;
const WORST_FIRST = Severity.literals;
export const worstOf = (all: ReadonlyArray<Severity>): Severity =>
  WORST_FIRST.find((one) => all.includes(one)) ?? "idea";

/** `declined` is what the person does not want to change. */
export const ProblemState = Schema.Literals(["open", "done", "declined"]);
export type ProblemState = typeof ProblemState.Type;

export const LONGEST_TITLE = 120;
export const LONGEST_TEXT = 4000;
export const LONGEST_ANSWER = 4000;

/** What one thread said of a problem, with what Loft knew of that thread then. */
export const Report = Schema.Struct({
  id: ReportId,
  /** None once it was deleted. */
  threadId: Schema.NullOr(ThreadId),
  /** The one that the thread was in then. */
  projectId: Schema.NullOr(ProjectId),
  /** The words that it is about, or else the message that the agent was at. */
  place: Schema.NullOr(Fragment),
  severity: Severity,
  wanted: Schema.String,
  happened: Schema.String,
  /** What the agent did in place of it. */
  instead: Schema.NullOr(Schema.String),
  wouldHelp: Schema.NullOr(Schema.String),
  /** As agents call it. */
  tool: Schema.NullOr(Schema.String),
  /** The plugin that has the tool, and its version if it did not come with Loft. */
  plugin: Schema.NullOr(Schema.Struct({ name: Schema.String, version: Schema.optionalKey(Schema.String) })),
  environments: Schema.Array(Schema.String),
  model: ModelId,
  harness: Schema.NullOr(EngineId),
  /** The version of Loft. */
  loft: Schema.String,
  /** In milliseconds since the epoch, as all times here. */
  at: Schema.Finite,
});
export type Report = typeof Report.Type;

export const CommentId = Schema.String.pipe(Schema.brand("ProblemCommentId"));
export type CommentId = typeof CommentId.Type;

export const ProblemComment = Schema.Struct({
  id: CommentId,
  text: Schema.String,
  byAgent: Schema.Boolean,
  threadId: Schema.NullOr(ThreadId),
  createdAt: Schema.Finite,
  updatedAt: Schema.Finite,
});
export type ProblemComment = typeof ProblemComment.Type;

export const ProblemUpdate = Schema.Struct({
  title: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_TITLE))),
  severity: Schema.optionalKey(Severity),
  addLink: Schema.optionalKey(Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_TEXT))),
  removeLink: Schema.optionalKey(Schema.NonEmptyString),
});
export type ProblemUpdate = typeof ProblemUpdate.Type;

const line = {
  links: Schema.Array(Schema.String),
  severity: Severity,
  id: ProblemId,
  /** It is known there alone. */
  zoneId: ZoneId,
  title: Schema.String,
  state: ProblemState,
  /** It may be there while the problem is open. */
  answer: Schema.NullOr(Schema.String),
  /** Whether an agent has said this last, and not the person. */
  isByAgent: Schema.Boolean,
  /** The thread that works on it, if the person has begun one. */
  workThreadId: Schema.NullOr(ThreadId),
  firstAt: Schema.Finite,
  lastAt: Schema.Finite,
};
export const ProblemLine = Schema.Struct({
  ...line,
  tool: Schema.NullOr(Schema.String),
  count: Schema.Int,
  /** The oldest first. */
  reports: Schema.Array(ReportId),
  blocked: Schema.Array(ThreadId),
});
export type ProblemLine = typeof ProblemLine.Type;

export const Problem = Schema.Struct({
  ...line,
  /** The oldest first. */
  reports: Schema.Array(Report),
  comments: Schema.Array(ProblemComment),
  /** How many threads are blocked by it and go on with an answer. */
  waiting: Schema.Int,
});
export type Problem = typeof Problem.Type;

/** Whether it waits for the person. */
export const isWaiting = ({ state, answer }: Pick<ProblemLine, "state" | "answer">): boolean =>
  state === "open" && answer === null;

const SAID: Readonly<Record<ProblemState, string>> = {
  open: "Problem answered",
  done: "Problem done",
  declined: "Problem won't be done",
};

/** What a message speaks of: `loft:problems/problem/<id>`. */
export const PROBLEM = "problem";

/**
 * The report that an answer to `report_problem` is about, by the beginning of its ID. Nothing else tells that of calls in
 * threads from before.
 */
export const reportIn = (answer: string): string | undefined => /\b(?:as|report) ([0-9a-f]{8})\b/.exec(answer)?.[1];

/** Stands in a thread that a problem blocked, once somebody has answered. */
export const ANSWERED = makeItemKind({
  plugin: PROBLEMS,
  name: "answered",
  version: 1,
  data: Schema.Struct({
    title: Schema.String,
    state: ProblemState,
    answer: Schema.NullOr(Schema.String),
    isByAgent: Schema.optionalKey(Schema.Boolean),
  }),
  text: ({ title, state, answer }) => [`${SAID[state]}: ${title}`, ...(answer === null ? [] : [answer])].join("\n"),
});
