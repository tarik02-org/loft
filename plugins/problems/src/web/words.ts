import type { ProblemLine, ProblemState, Severity } from "../Problem.ts";
import { isWaiting } from "../Problem.ts";
import type { Tone } from "@loft/ui/notes";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";

export const SEVERITIES: Readonly<Record<Severity, { readonly name: string; readonly tone: Tone }>> = {
  blocked: { name: "Blocked", tone: "bad" },
  slowed: { name: "Slowed down", tone: "warning" },
  idea: { name: "Idea", tone: "quiet" },
};

export const STATES: Readonly<Record<ProblemState, string>> = {
  open: "Open",
  done: "Done",
  declined: "Won't do",
};

/** How a problem does, in a word or two. */
export const standingOf = (
  line: Pick<ProblemLine, "state" | "answer" | "severity">,
): { readonly name: string; readonly tone: Tone } =>
  isWaiting(line)
    ? SEVERITIES[line.severity]
    : line.state === "open"
      ? { name: "Answered", tone: "good" }
      : { name: STATES[line.state], tone: line.state === "done" ? "good" : "quiet" };

export const factsOf = ({ count, lastAt, tool }: Pick<ProblemLine, "count" | "lastAt" | "tool">, now: number): string =>
  [Plural.count(count, "report"), Elapsed.ago(lastAt, now), ...(tool === null ? [] : [tool])].join(" · ");
