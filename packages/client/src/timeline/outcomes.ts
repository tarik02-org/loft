import type { CallId } from "@loft/domain/CallId";
import { mentionsIn, withoutSign } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import { factsOf } from "@loft/domain/ToolFacts";

import type { ToolResult } from "#/timeline/row.ts";
import type { OutcomeHead } from "#/timeline/surroundings.ts";
import { callLabel, rowCallLabel } from "#/timeline/toolLabels.ts";

/** What a call came to that was left, as its result. */
export const resultOfLeft = ({
  callId,
  name,
  state,
  text,
  attachments,
  cards,
  images,
  calls,
  ...facts
}: Thread.OutcomeItem): ToolResult => ({
  _tag: "ToolResult",
  callId,
  name,
  text,
  ...factsOf(facts),
  isError: state === "failed",
  ...(state === "stopped" ? { stopped: true } : {}),
  ...(attachments === undefined ? {} : { attachments }),
  ...(cards === undefined ? {} : { cards }),
  ...(images === undefined ? {} : { images }),
  ...(calls === undefined ? {} : { calls }),
});
/** What a call came to that the agent went on without, if it is known here. */
export function outcomeOf(outcomes: ReadonlyArray<OutcomeHead>, callId: CallId) {
  const item = outcomes.find(({ content }) => content.callId === callId);
  return item === undefined || item.content.state === "elsewhere"
    ? undefined
    : { item, content: resultOfLeft(item.content) };
}
const COMMAND_STATE: Record<Thread.OutcomeItem["state"], string> = {
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  elsewhere: "In the first thread",
  silent: "Silent for long",
};

/** Why the agent goes on: something has ended that it had started. */
export function outcomeLabel(
  { callId, name, state, text, byPerson, byAccess }: Thread.OutcomeItem,
  call: Thread.ToolCall | undefined,
): string {
  if (byAccess !== undefined) {
    return `${byAccess} answered`;
  }
  if (byPerson !== undefined) {
    return "You answered";
  }
  const source = call ?? { callId, name, arguments: {} };
  if (name === "bash" || name === "codemode") {
    return `${COMMAND_STATE[state]} · ${rowCallLabel({ call: source, status: "done" })}`;
  }
  // A call about another thread answers with a link to it, which has its title.
  const linked = mentionsIn(text).find(({ plugin, kind }) => plugin === undefined && kind === "thread");
  const label = callLabel({
    call: source,
    status: state === "elsewhere" || state === "silent" ? "running" : state,
    thread: linked && withoutSign(linked.label),
  });
  const more: Partial<Record<typeof state, string>> = {
    done: " · done",
    elsewhere: " · in the first thread",
    silent: " · silent for long",
  };
  return `${label}${more[state] ?? ""}`;
}
