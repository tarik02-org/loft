import { Caller } from "@loft/plugin/server/Caller";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Assigned, Moved } from "./answers.ts";
import { As, makeKit, tool } from "./kit.ts";

const Issue = {
  issue: Schema.optionalKey(Schema.String),
  ...As,
};

/** What agents do with issues that go through a workflow, as those of Jira do. */
export const trackerTools = Tools.addMade(
  Effect.gen(function* () {
    const { links, using, meant, meet, areUseful } = yield* makeKit();
    return {
      set: "issues",
      areUseful: areUseful("tracker"),
      instructions:
        "Change the status of an issue in a tracker such as Jira, or whose it is, only when that is a part of what you were asked to do.",
      tools: [
        tool({
          name: "move",
          category: "write",
          description: "Changes the status of an issue, along the ways that its workflow has.",
          input: Schema.Struct({
            ...Issue,
            to: Schema.NonEmptyString.annotate({
              description:
                "A `status` of `canMoveTo` in `issues__read`, or a `by`, which is the name of the way there.",
            }),
          }),
          output: Moved,
          run: Effect.fnUntraced(function* ({ issue, account, to }) {
            const { threadId } = yield* Caller;
            const { name } = yield* using(meant.item(issue, "issue", account), (ref) => links.move(ref, to, threadId));
            return { status: name };
          }),
        }),
        tool({
          name: "assign",
          category: "write",
          description: "Assigns an issue to somebody, or to nobody.",
          input: Schema.Struct({
            ...Issue,
            to: Schema.NonEmptyString.annotate({
              description: "A name or an email address, `me` for the account, or `nobody`.",
            }),
          }),
          output: Assigned,
          run: Effect.fnUntraced(function* ({ issue, account, to }) {
            const { threadId } = yield* Caller;
            const person = yield* using(meant.item(issue, "issue", account), (ref) =>
              Effect.tap(links.assign(ref, to === "nobody" ? null : to, threadId), (one) =>
                meet(ref.accountId, [one], "given"),
              ),
            );
            return { assigned: person?.login ?? null };
          }),
        }),
      ],
    };
  }),
);
