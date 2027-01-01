import type * as Thread from "@loft/domain/Thread";
import type { CallKind } from "@loft/domain/ThreadView";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";

import { programOf } from "#/timeline/commandProgram.ts";
import { usedTogether } from "#/timeline/pluginCalls.ts";
import type { Work } from "#/timeline/row.ts";
import { argument, serverCall, textIn, textInJson } from "#/timeline/toolCalls.ts";
import { lookOf } from "#/timeline/toolLooks.ts";
import type { Action, WorkIcon } from "#/timeline/toolLooks.ts";
import { calledServer } from "#/connection/serverTitles.ts";

// What rows call the agent's calls and thoughts, one by one and together.

type Call = Extract<Work["content"], { readonly _tag: "Call" }>;

const skillRead = ({ call }: Call) => lookOf(call.name).skill?.(call);

export function kindOf({ content }: Work): { readonly action: Action; readonly icon: WorkIcon } {
  return content._tag === "Thought"
    ? { action: "thought", icon: "brain" }
    : skillRead(content) === undefined
      ? lookOf(content.call.name)
      : { action: "skill", icon: "book" };
}

const kinds = new WeakMap<Thread.ToolCall, CallKind>();
/** What a call is for. */
export function callKindOf(call: Thread.ToolCall): CallKind {
  const { kind } = lookOf(call.name);
  if (typeof kind === "string") {
    return kind;
  }
  const own = kinds.get(call) ?? kind(call);
  kinds.set(call, own);
  return own;
}

const HEADLINE = /^\s*(?:\*\*(?<bold>[^*]+)\*\*|#{1,6}\s+(?<title>.+?))\s*$/;

/** What some models put over each part of a thought, without its signs. */
export const headlinesOf = (thought: string): ReadonlyArray<string> =>
  thought.split("\n").flatMap((line) => {
    const { bold, title } = HEADLINE.exec(line)?.groups ?? {};
    const headline = (bold ?? title ?? "").replaceAll(/[*`]/g, "").trim();
    return headline === "" ? [] : [headline];
  });

/** The head of a result may have only the first of many. */
const callCount = ({ calls, answer }: Call): number =>
  answer?.parts.find(({ path }) => path === "/calls")?.count ?? calls.length;

/** Arguments that say what a call is about, the one that says most first. */
const TELLING = ["description", "command", "title", "path", "attachment", "link", "message", "name", "query", "url"];

/** What a script's call was about, from its arguments, which may be cut. */
export function scriptCallLabel({ name, input }: Pick<Thread.ScriptCall, "name" | "input">): string {
  const said = TELLING.flatMap((key) => {
    const found = textInJson(input, key);
    return found === undefined ? [] : [found];
  })[0];
  const ofServer = serverCall(name);
  const called = ofServer === undefined ? name : `${calledServer(ofServer.server)} · ${ofServer.tool}`;
  return said === undefined || said === ""
    ? called
    : lookOf(name).action === "command"
      ? Excerpt.line(said)
      : `${called} ${Excerpt.line(said)}`;
}

interface Labelled {
  readonly call: Thread.ToolCall;
  readonly status: Work["status"];
  /** How many calls a script has made. */
  readonly made?: number;
  readonly thread?: string | undefined;
}
/** What a call is called, also one that is no row. */
export const callLabel = ({ call, status, made = 0, thread }: Labelled): string =>
  lookOf(call.name).label({ call, status, made, thread }) ?? call.name;

/** Only the collapsed rows, not what a person is asked to approve. */
export function rowCallLabel(one: Labelled): string {
  const { call } = one;
  if (call.name === "bash" && !textIn(call, "description")?.trim()) {
    const command = textIn(call, "command")?.trim();
    if (command !== undefined && (command.length > 100 || /[\r\n]/.test(command))) {
      const program = programOf(command, textIn(call, "shell"));
      return program !== undefined && /^[\w.+-]{1,40}$/.test(program) ? `${program} …` : "Shell script";
    }
  }
  return callLabel(one);
}

/** The same as done, for what is said of a call elsewhere, also of one that a script made. */
export const calledLabel = (call: Thread.ToolCall | Thread.ScriptCall, thread?: string): string =>
  "input" in call ? scriptCallLabel(call) : callLabel({ call, status: "done", thread });

export const isRefused = (content: Work["content"]): boolean =>
  content._tag === "Call" && content.result?.isRefused === true;

/** Whether it never began, as a message was there first. */
const wasNotRun = (content: Work["content"]): boolean => content._tag === "Call" && content.result?.left === "notRun";

/** A row's label. `thread` is the title of the thread that it is about, `threadOf` in `toolCalls.ts`. */
export function workLabel({ content, status }: Work, thread?: string): string {
  if (content._tag === "Thought") {
    const headlines = headlinesOf(content.text);
    return headlines.length > 0
      ? headlines.join(" · ")
      : Excerpt.line(content.text.replaceAll(/[*`]/g, "")) || "Thought";
  }
  if (wasNotRun(content)) {
    // The words of one that was stopped say what it was about, and nobody has stopped this one.
    const about = rowCallLabel({ call: content.call, status: "stopped", thread }).replace(/^Stopped · ?/, "");
    return `Not run · ${about}`;
  }
  // Of all others, the words for a failure say that it was not done.
  return isRefused(content) && lookOf(content.call.name).action === "command"
    ? `Refused · ${rowCallLabel({ call: content.call, status: "done" })}`
    : rowCallLabel({ call: content.call, status, made: callCount(content), thread });
}

const PROGRAM = { running: "Running", done: "Ran", failed: "Failed", stopped: "Stopped" } as const;

/** The label of the line that shows what goes on now: a command is named by its program. */
export function liveLabel(work: Work, thread?: string): string {
  const command = argument(work, "command");
  if (
    work.content._tag === "Thought" ||
    wasNotRun(work.content) ||
    command === undefined ||
    argument(work, "description") !== undefined
  ) {
    return workLabel(work, thread);
  }
  return `${PROGRAM[work.status]} ${programOf(command, argument(work, "shell")) ?? "command"}`;
}

function actionLabel(action: Action, works: ReadonlyArray<Work>): string {
  const files = new Set(works.map((work) => argument(work, "path") ?? work.id)).size;
  switch (action) {
    case "command":
      return `Ran ${Plural.count(works.length, "command")}`;
    case "script":
      return works.length === 1 ? "Ran a script" : `Ran ${works.length} scripts`;
    case "read":
      return `Read ${Plural.count(files, "file")}`;
    case "skill": {
      const skills = new Set(
        works.map(({ content }) => (content._tag === "Call" ? skillRead(content)?.skill : undefined)),
      ).size;
      return `Read ${Plural.count(skills, "skill")}`;
    }
    case "edit":
      return `Changed ${Plural.count(files, "file")}`;
    case "server": {
      const servers = new Set(
        works.map(({ content }) => (content._tag === "Call" ? serverCall(content.call.name)?.server : undefined)),
      );
      return `Called ${[...servers]
        .filter((server) => server !== undefined)
        .map(calledServer)
        .join(", ")}${works.length === 1 ? "" : ` ${works.length} times`}`;
    }
    case "other":
      return `Used ${Plural.count(works.length, "tool")}`;
    case "thought":
      return works.length === 1 ? "Thought" : `Thought (×${works.length})`;
    default:
      return usedTogether(action.slice("plugin ".length), works.length) ?? `Used ${Plural.count(works.length, "tool")}`;
  }
}

const PRIORITY: Readonly<Record<Exclude<Action, `plugin ${string}`>, number>> = {
  command: 0,
  script: 0,
  edit: 0,
  server: 0,
  skill: 0,
  read: 1,
  other: 2,
  thought: 3,
};

const priorityOf = (action: Action): number => Object.entries(PRIORITY).find(([one]) => one === action)?.[1] ?? 1;

/** `Ran 3 commands and changed 2 files`: the two actions that say most, in the order they came. */
export function groupSummary(works: ReadonlyArray<Work>): string {
  const calls = works.filter((work) => work.content._tag === "Call");
  if (calls.length === 0) {
    return actionLabel("thought", works);
  }
  const groups = [...Map.groupBy(calls, (work) => kindOf(work).action)].map(([action, members], index) => ({
    action,
    members,
    index,
  }));
  const selected = groups
    .toSorted((a, b) => priorityOf(a.action) - priorityOf(b.action) || a.index - b.index)
    .slice(0, 2)
    .toSorted((a, b) => a.index - b.index);
  const labels = selected.map(({ action, members }) => actionLabel(action, members));
  const rest = calls.length - selected.reduce((count, { members }) => count + members.length, 0);
  if (rest > 0) {
    labels.push(`Performed ${Plural.count(rest, "other action")}`);
  }
  const clauses = labels.map((label, index) => (index === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1)));
  return clauses.length < 3 ? clauses.join(" and ") : `${clauses.slice(0, -1).join(", ")}, and ${clauses.at(-1) ?? ""}`;
}

/** The icon of what a group has in common. */
export function sameKind(works: ReadonlyArray<Work>): WorkIcon {
  const calls = works.filter((work) => work.content._tag === "Call");
  const icons = new Set((calls.length === 0 ? works : calls).map((work) => kindOf(work).icon));
  const [icon] = icons;
  return icons.size === 1 && icon !== undefined ? icon : "hammer";
}
