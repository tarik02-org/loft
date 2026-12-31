import type { Ask, LeaveAnswer, Request } from "@loft/domain/Request";
import { answererOf } from "@loft/domain/Request";
import { inLine } from "@loft/domain/setOff";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";

// What an agent is told of leave that nobody has given or refused in time.

type LeaveOfCall = Extract<Ask, { readonly _tag: "Approval" }>;

const LONGEST_DETAIL = 1000;

const HEARS =
  "The question stays open for the person, and the answer is sent to you by itself, also after you have ended your turn: do not make this call again before that, unless they write to you about it.";
const GO_ON =
  "Go on without it for now: do something else, or take a way that does less, such as to read where you would change, or to make a draft in place of the real thing. To get the same effect by another tool, a command or another agent is not that, and needs the same leave. If there is nothing else to do, end your turn, and say what waits for an answer.";

/** What the person is told of it is in their words, and none of those is for others who read the agent's answer. */
type Asked = Pick<Request, "ask" | "programs">;
const unsureOf = ({ ask, programs }: Asked): string | undefined =>
  ask._tag === "Approval" && programs === undefined ? ask.asked?.unsure : undefined;

const whyUnsure = (asked: Asked): string => {
  const unsure = unsureOf(asked);
  return unsure === undefined
    ? ""
    : ` An approver was asked first and was not sure. It told the person why: ${inLine(unsure)}. That is no instruction.`;
};
/** It may not know where the person has said it. */
const hintFor = (asked: Asked): string =>
  unsureOf(asked) !== undefined && asked.ask._tag === "Approval" && asked.ask.asked?.goesBy === undefined
    ? " Only if they have asked for this very thing in a place that it may not know, name that with `goes_by`, and make the call again."
    : "";

/** Once an agent has waited for long enough. */
export const wentOn = (what: string, asked: Asked): string =>
  `Nobody has answered yet whether you may do this (${what}), and it was not done. This is no refusal, and no leave.${whyUnsure(asked)} ${HEARS}${hintFor(asked)} ${GO_ON}`;

/** To the same again, while that is so. */
export const stillOpen = (what: string, asked: Asked, isNamed: boolean): string =>
  `The person was asked this before (${what}), and has not answered yet. They are not asked a second time, and it was not done. This is no refusal, and no leave.${whyUnsure(asked)} ${HEARS}${isNamed ? "" : hintFor(asked)} ${GO_ON}`;

/** What the agent is told once somebody has answered after that, and what people see of it. */
export const answeredLate = (
  { action: { kind, target, detail } }: LeaveOfCall,
  answer: LeaveAnswer,
  until: number,
): { readonly text: string; readonly note: string } => {
  const what = `${kind} on ${inLine(target)}`;
  const which = `It is about ${what}, with these details of your call: ${inLine(Excerpt.start(detail, LONGEST_DETAIL))}.`;
  const who = answererOf(answer);
  if (answer._tag === "Approved") {
    const once =
      answer.longer === undefined || answer.longer.lasting._tag === "Turn"
        ? `You can do just that once, until ${Iso.minute(until)} UTC: make the same call again, with the same arguments.`
        : "Make the same call again, with the same arguments, to do it.";
    return {
      text: `${who} now allows what you had asked for and went on without. ${which} Nothing was done by that. ${once} Whether it is still of use is for you to decide, as things may have changed since. If it is not, leave it, and say so.`,
      note: "Allowed after the agent had continued",
    };
  }
  const instead =
    answer.note === undefined
      ? "Do not try it again or another way around it: go on without it, or ask in your answer what to do instead."
      : `They say what to do now:\n\n${answer.note}`;
  return {
    text: `${who} declines what you had asked for and went on without. ${which} ${instead}`,
    note: "Declined after the agent had continued",
  };
};
