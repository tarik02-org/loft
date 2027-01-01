import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Projects } from "@loft/plugin/server/Projects";
import { Threads } from "@loft/plugin/server/Threads";
import { Tools } from "@loft/plugin/server/Tools";
import { Versions } from "@loft/plugin/server/Versions";
import { Work } from "@loft/plugin/server/Work";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { PROBLEMS, Severity } from "../Problem.ts";
import { errorIn } from "./likeness.ts";
import { managing } from "./managing.ts";
import { Problems } from "./Problems.ts";
import { toldOf } from "./problemText.ts";

const LONGEST_TOOL = 80;

const REPORT = PluginTool.makeAction({ plugin: PROBLEMS, name: "report", does: "report a problem of Loft" });

const said = (description: string) => Schema.optionalKey(Schema.String.annotate({ description }));

const Input = Schema.Struct({
  title: said("What is wrong, in a line. Needed for a new report, as are the next three"),
  wanted: said("What you wanted to do"),
  happened: said("What happened, with the exact words of the error in quotation marks"),
  severity: Schema.optionalKey(
    Severity.annotate({ description: "`blocked` if you can't do a part of your work; `idea` if nothing is wrong" }),
  ),
  instead: said("The way around that you found: the next agent is told"),
  would_help: said("What would have helped"),
  tool: said("What it is about: `change_environment`, `git fetch`"),
  same_as: said("The problem that it is one more case of, as an answer named it"),
  report: said("One of yours, to add `same_as` or `instead` to"),
});

/** Agents and scripts call the same tool by several names. */
const plainName = (tool: string): string =>
  Excerpt.clip(Excerpt.line(tool).replace(/^(?:tools\.|mcp__loft__)/, ""), LONGEST_TOOL);

/** What agents have to tell of a problem. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const problems = yield* Problems;
    const projects = yield* Projects;
    const threads = yield* Threads;
    const versions = yield* Versions;
    const work = yield* Work;
    const callerOf = Effect.fnUntraced(function* ({ callId }: Pick<Tool.ToolCall, "callId">) {
      const { threadId, projectId } = yield* Caller;
      if ((yield* work.reachOf({ threadId, callId })).isForOutside) {
        return yield* Tool.failed("This can't be used while somebody outside has a hand in the work.");
      }
      const { zone } = yield* projects.whereabouts(projectId);
      return { threadId, projectId, zone, zoneId: zone.id };
    });
    return {
      instructions:
        "When a tool, an environment or a setting of Loft keeps you from something or costs you a detour, tell it with `report_problem` before you go on or finish, also if you found a way around: the person can only mend what they hear of.",
      // What is told here is for the person and for their agents. Whoever writes from outside gets nothing of it, and
      // has nothing to put on that page.
      areForPersonAlone: true,
      tools: [
        PluginTool.make({
          name: "report",
          knownAs: "report_problem",
          category: "write",
          description:
            "Report what is wrong or missing in Loft itself: its tools, environments and settings. You are answered with what is known about it, such as a way around. It is not for bugs of the project that you work on, not in place of `ask_person`, and not to ask for leave: a report changes nothing.",
          input: Input,
          // Nobody is asked, on any level: it only tells the person something.
          asks: { action: REPORT, of: () => Effect.succeed([]) },
          // Its answers quote what was reported elsewhere.
          isRepeating: true,
          // A call makes one report.
          mayRepeat: true,
          run: Effect.fnUntraced(function* (
            { title, wanted, happened, severity, instead, would_help: wouldHelp, tool, same_as: sameAs, report },
            { callId },
          ) {
            const { threadId, projectId, zone } = yield* callerOf({ callId });
            const call = { threadId, callId };
            const by = { ...call, zoneId: zone.id };
            if (report !== undefined) {
              const change = {
                sameAs,
                ...(instead === undefined ? {} : { instead }),
                ...(wouldHelp === undefined ? {} : { wouldHelp }),
              };
              return toldOf(yield* Effect.catchTag(problems.amend(by, report, change), "NotReported", Tool.toFailure));
            }
            if (!title?.trim() || !wanted?.trim() || !happened?.trim() || severity === undefined) {
              return yield* Tool.failed("Say `title`, `wanted`, `happened` and `severity`.");
            }
            const { model, engine } = yield* Effect.catchTag(threads.get(threadId), "NotFound", Tool.toFailure);
            const about = tool === undefined || tool.trim() === "" ? null : plainName(tool);
            const owner = about === null ? undefined : yield* versions.ofTool(about);
            const quoted = yield* threads.quoted(call, errorIn(happened) ?? happened);
            const place = quoted?.reference;
            const reported = yield* Effect.catchTag(
              problems.report(by, {
                title,
                wanted,
                happened,
                severity,
                sameAs,
                instead: instead ?? null,
                wouldHelp: wouldHelp ?? null,
                tool: about,
                projectId,
                place:
                  place === undefined
                    ? null
                    : {
                        threadId: place.threadId,
                        position: place.position,
                        path: place.path,
                        start: place.start,
                        end: place.end,
                      },
                plugin:
                  owner === undefined
                    ? null
                    : { name: owner.name, ...(owner.version === undefined ? {} : { version: owner.version }) },
                environments: zone.environments.map(({ name }) => name),
                model,
                harness: engine,
                loft: versions.loft,
              }),
              "NotReported",
              Tool.toFailure,
            );
            return toldOf(reported);
          }),
        }),
        ...managing({ problems, callerOf }),
      ],
    };
  }),
);
