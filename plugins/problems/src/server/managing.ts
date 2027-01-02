import { mentionHref } from "@loft/domain/Mention";
import { strangersData } from "@loft/domain/setOff";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Tool from "@loft/engine/Tool";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Caller } from "@loft/plugin/server/Caller";
import * as Iso from "@loft/utils/Iso";
import * as JsonText from "@loft/utils/JsonText";
import * as Plural from "@loft/utils/Plural";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { LONGEST_ANSWER, LONGEST_TEXT, ProblemUpdate, ProblemState, Severity } from "../Problem.ts";
import type { Problems } from "./Problems.ts";
import type { KeptProblem } from "./ProblemStore.ts";
import { shortOf } from "./problemText.ts";

// With which an agent goes through what was reported, as the person does on their page.

const MANAGING = { rareFor: "going through the problems that agents have reported" };
/** The last ones of each. An outage has many, and they say the same. */
const MOST_REPORTS = 10;

const Line = Schema.Struct({
  problem: Schema.String.annotate({ description: "What the other tools know it by" }),
  title: Schema.String,
  state: ProblemState,
  answer: Schema.NullOr(Schema.String),
  answered_by: Schema.NullOr(Schema.Literals(["person", "agent"])),
  severity: Severity,
  tool: Schema.NullOr(Schema.String),
  reports: Schema.Int,
  last: Schema.String,
});
const Read = Schema.Struct({
  ...Line.fields,
  links: Schema.Array(Schema.String),
  comments: Schema.Array(
    Schema.Struct({
      text: Schema.String,
      by: Schema.Literals(["person", "agent"]),
      thread: Schema.NullOr(Schema.String),
      created: Schema.String,
      updated: Schema.String,
    }),
  ),
  latest: Schema.Array(
    Schema.Struct({
      at: Schema.String,
      thread: Schema.NullOr(Schema.String),
      severity: Severity,
      wanted: Schema.String,
      happened: Schema.String,
      instead: Schema.NullOr(Schema.String),
      would_help: Schema.NullOr(Schema.String),
      tool: Schema.NullOr(Schema.String),
      environments: Schema.Array(Schema.String),
      loft: Schema.String,
    }),
  ),
});

const lineOf = ({ id, title, state, answer, isByAgent, reports, severity, lastAt }: KeptProblem): typeof Line.Type => ({
  problem: shortOf(id),
  title,
  state,
  answer,
  answered_by: answer === null && state === "open" ? null : isByAgent ? "agent" : "person",
  severity,
  tool: reports.find(({ tool }) => tool !== null)?.tool ?? null,
  reports: reports.length,
  last: Iso.of(lastAt),
});
export const readOf = (problem: KeptProblem): typeof Read.Type => ({
  ...lineOf(problem),
  links: problem.links,
  comments: problem.comments.map(({ text, byAgent, threadId, createdAt, updatedAt }) => ({
    text,
    by: byAgent ? "agent" : "person",
    thread: threadId === null ? null : mentionHref({ kind: "thread", id: threadId }),
    created: Iso.of(createdAt),
    updated: Iso.of(updatedAt),
  })),
  latest: problem.reports
    .slice(-MOST_REPORTS)
    .map(({ at, threadId, severity, wanted, happened, instead, wouldHelp, tool, environments, loft }) => ({
      at: Iso.of(at),
      thread: threadId === null ? null : mentionHref({ kind: "thread", id: threadId }),
      severity,
      wanted,
      happened,
      instead,
      would_help: wouldHelp,
      tool,
      environments,
      loft,
    })),
});

const DATA = strangersData("What the problems and their reports say");
export const asData = <Value>(value: Value) => ({ value, text: `${DATA}\n${JsonText.of(value)}` });

const NAMES = Schema.NonEmptyArray(Schema.String).annotate({ description: "As `problems__list` names them" });

interface Options {
  readonly problems: Problems["Service"];
  /** Who calls. It fails while somebody outside has a hand in the work. */
  readonly callerOf: (
    call: Pick<Tool.ToolCall, "callId">,
  ) => Effect.Effect<{ readonly threadId: ThreadId; readonly zoneId: ZoneId }, Tool.ToolFailure, Caller>;
}

export const managing = ({ problems, callerOf }: Options): ReadonlyArray<PluginTool.PluginTool> => {
  /** Those with these names, or none: so nothing is changed where one of them is wrong. */
  const named = Effect.fnUntraced(function* (zoneId: ZoneId, names: ReadonlyArray<string>) {
    const all = yield* problems.ofZone(zoneId);
    return yield* Effect.forEach(new Set(names.map((name) => shortOf(name.trim()))), (name) => {
      const found = all.find(({ id }) => shortOf(id) === name);
      return found === undefined
        ? Tool.failed(`There is no problem ${JsonText.of(name)} here.`)
        : Effect.succeed(found);
    });
  });

  const single = Effect.fnUntraced(function* (zoneId: ZoneId, name: string) {
    const [one] = yield* named(zoneId, [name]);
    return yield* Effect.orDie(Effect.fromNullishOr(one));
  });

  return [
    PluginTool.make({
      name: "list",
      ...MANAGING,
      category: "read",
      description: "List the problems of Loft that agents have reported in this zone, the one reported last first.",
      input: Schema.Struct({ state: Schema.optionalKey(ProblemState) }),
      output: Schema.Array(Line),
      isRepeating: true,
      run: Effect.fnUntraced(function* ({ state }, call) {
        const { zoneId } = yield* callerOf(call);
        const all = yield* problems.ofZone(zoneId);
        return asData(all.filter((one) => state === undefined || one.state === state).map(lineOf));
      }),
    }),
    PluginTool.make({
      name: "read",
      ...MANAGING,
      category: "read",
      description: `Read some of these problems with links, comments and reports, of each the last ${MOST_REPORTS}.`,
      input: Schema.Struct({ problems: NAMES }),
      output: Schema.Array(Read),
      isRepeating: true,
      run: Effect.fnUntraced(function* ({ problems: names }, call) {
        const { zoneId } = yield* callerOf(call);
        return asData((yield* named(zoneId, names)).map(readOf));
      }),
    }),
    PluginTool.make({
      name: "comment",
      ...MANAGING,
      category: "write",
      description: "Add a note to one problem without changing its answer or waking threads.",
      input: Schema.Struct({
        problem: Schema.String,
        text: Schema.NonEmptyString.check(Schema.isMaxLength(LONGEST_TEXT)),
      }),
      run: Effect.fnUntraced(function* ({ problem, text }, call) {
        const { zoneId, threadId } = yield* callerOf(call);
        const { id } = yield* single(zoneId, problem);
        yield* problems
          .comment(id, text, { by: threadId })
          .pipe(Effect.catchTag(["ProblemGone", "Rejected"], Tool.toFailure));
        return "Comment added.";
      }),
    }),
    PluginTool.make({
      name: "update",
      ...MANAGING,
      category: "write",
      description:
        "Change a problem's title or severity, or attach or remove an issue or pull request (web address or owner/repo#123). The reports stay as they are.",
      input: Schema.Struct({ problem: Schema.String, ...ProblemUpdate.fields }),
      run: Effect.fnUntraced(function* ({ problem, ...change }, call) {
        const { zoneId } = yield* callerOf(call);
        const { id } = yield* single(zoneId, problem);
        yield* problems.update(id, change).pipe(Effect.catchTag(["ProblemGone", "Rejected"], Tool.toFailure));
        return "Problem updated.";
      }),
    }),
    PluginTool.make({
      name: "answer",
      ...MANAGING,
      category: "write",
      description:
        "Set the state of some of these problems, with an answer. Threads that one blocks get it and go on, and so does every agent that reports the same later. They are told that it is from an agent.",
      input: Schema.Struct({
        problems: NAMES,
        state: ProblemState.annotate({
          description: "`done`: it is solved, and open again if it is reported again. `declined`: it stays as it is",
        }),
        answer: Schema.optionalKey(
          Schema.String.check(Schema.isMaxLength(LONGEST_ANSWER)).annotate({
            description: "What was changed, or what agents should do instead. Without it, the one that is there stays",
          }),
        ),
      }),
      // Threads hear of the same answer once.
      mayRepeat: true,
      run: Effect.fnUntraced(function* ({ problems: names, state, answer }, call) {
        const { threadId, zoneId } = yield* callerOf(call);
        const told = yield* Effect.forEach(yield* named(zoneId, names), (one) =>
          problems
            .answer(one.id, { state, answer: answer ?? one.answer ?? "", by: threadId })
            .pipe(Effect.catchTag(["ProblemGone", "Rejected"], Tool.toFailure)),
        );
        const count = told.reduce((sum, some) => sum + some, 0);
        return `${Plural.count(told.length, "problem")} answered. ${Plural.count(count, "blocked thread")} told.`;
      }),
    }),
    PluginTool.make({
      name: "merge",
      ...MANAGING,
      category: "write",
      description:
        "Move all reports of some of these problems into another one, where all are the same fault, such as one outage. Their own titles and answers are gone then, and it can't be undone.",
      input: Schema.Struct({
        problems: NAMES,
        into: Schema.String.annotate({ description: "The one that stays, with its title and answer" }),
      }),
      run: Effect.fnUntraced(function* ({ problems: names, into }, call) {
        const { zoneId } = yield* callerOf(call);
        const all = yield* named(zoneId, [into, ...names]);
        const [stays, ...others] = all;
        if (stays === undefined || others.length === 0) {
          return yield* Tool.failed("Name others than the one that they go into.");
        }
        yield* Effect.forEach(
          others,
          ({ id }) => problems.join(id, stays.id).pipe(Effect.catchTag(["ProblemGone", "Rejected"], Tool.toFailure)),
          {
            discard: true,
          },
        );
        const count = all.reduce((sum, { reports }) => sum + reports.length, 0);
        return `Merged: ${shortOf(stays.id)} has ${Plural.count(count, "report")} now.`;
      }),
    }),
  ];
};
