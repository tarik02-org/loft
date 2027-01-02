import type { AssistantItem, ThreadId } from "./Thread.ts";
import { replaceWritten, writtenParts } from "./writtenTags.ts";

const TAGS = ["reply", "forward", "react"] as const;

/**
 * What an agent says to somebody in a service, in the middle of what it writes: `<reply to="harbour">Six.</reply>`. With
 * `<forward on="418" to="pier"/>` what somebody else wrote goes there as theirs, and `<react on="418" to="pier" with="👍"/>`
 * puts a reaction on it. Both are told of as a reply is. An agent of another thread that asked is answered in the same way,
 * `<reply to="agent:3f2a9c1e">`. All else that it writes is for whoever reads the thread. It is read here for both the
 * server, which sends it, and the app, which shows it. Only what an agent wrote is ever read so: in what comes from elsewhere it is a text like any other.
 */
export interface Reply {
  readonly _tag: "Reply";
  /** The short name of a place or of an agent that asked, or `nobody`. Empty if the agent named none. */
  readonly to: string;
  /** Beside the conversation, in the channel that it is in. */
  readonly isInChannel: boolean;
  /** The message there that it is an answer to, by what that is called in the text for the agent. */
  readonly on: string | undefined;
  /** Words of that message, which are shown with the answer where a service has a way. */
  readonly quote: string | undefined;
  /** Set where it says nothing itself, but passes these messages on: what each is called in the text for the agent. */
  readonly forwards: ReadonlyArray<string> | undefined;
  /** Set where it says nothing itself, but puts this on the message, or takes its own back. */
  readonly reaction: { readonly emoji: string; readonly isBack: boolean } | undefined;
  readonly text: string;
  /** Where that begins in the whole. */
  readonly start: number;
  readonly isClosed: boolean;
}
export interface Words {
  readonly _tag: "Words";
  readonly text: string;
  readonly start: number;
}
export type Said = Reply | Words;

/** That silence is meant. */
export const NOBODY = "nobody";

/** While more is written, `isWhole` is false, and what there is of a reply only ever grows. */
export const repliesIn = (text: string, isWhole = true): ReadonlyArray<Said> =>
  writtenParts(text, TAGS, { isWhole }).map((one) => {
    if (one._tag === "Words") {
      return one;
    }
    const { attributes, start, isClosed } = one;
    const isForward = one.name === "forward";
    const isReaction = one.name === "react";
    const back = attributes.get("without")?.trim();
    const on = attributes.get("on")?.trim() || undefined;
    return {
      _tag: "Reply",
      to: attributes.get("to")?.trim() ?? "",
      isInChannel: attributes.get("in") === "channel",
      on: isForward ? undefined : on,
      quote: isForward || isReaction ? undefined : attributes.get("quote")?.trim() || undefined,
      forwards: isForward ? (on ?? "").split(/[\s,]+/).filter((name) => name !== "") : undefined,
      reaction: isReaction
        ? { emoji: back ?? attributes.get("with")?.trim() ?? "", isBack: back !== undefined }
        : undefined,
      text: isForward || isReaction ? "" : one.inside,
      start,
      isClosed,
    };
  });

/** Before the name of an agent. No place has one like it: their names are letters, numbers and hyphens. */
const AGENT = "agent:";

/** By which the agent of another thread is answered. */
export const agentName = (id: ThreadId): string => `${AGENT}${id.slice(-8)}`;

export const isToAgent = ({ to }: Pick<Reply, "to">): boolean => to.startsWith(AGENT);

/** Nothing where it answers no agent. */
export function toAgentsIn(text: string, isWhole = true): AssistantItem["toAgents"] {
  if (!text.includes(AGENT)) {
    return undefined;
  }
  const said = repliesIn(text, isWhole).filter((one) => one._tag === "Words" || one.to !== NOBODY);
  const answers = said.flatMap((one) => (one._tag === "Reply" && isToAgent(one) ? [one.to] : []));
  return answers.length === 0 ? undefined : { names: [...new Set(answers)], isAll: answers.length === said.length };
}

/** The same of an answer that may be here in part, or from a version of Loft that did not keep it. */
export const toAgentsOf = ({ toAgents, text, stopped }: AssistantItem): AssistantItem["toAgents"] =>
  toAgents ?? toAgentsIn(text, stopped !== true);

interface HowWritten {
  readonly isWhole?: boolean;
  readonly isCutOff?: boolean;
}

/** All that an agent is told there, by its name. Of what was cut off it is what had an end. */
export const partsFor = (
  text: string,
  name: string,
  { isWhole = true, isCutOff = false }: HowWritten = {},
): ReadonlyArray<string> =>
  repliesIn(text, isWhole)
    .flatMap((one) => (one._tag === "Reply" && one.to === name && (one.isClosed || !isCutOff) ? [one.text] : []))
    .filter((words) => words !== "");

export const answerIn = (text: string, name: string, how?: HowWritten): string =>
  partsFor(text, name, how).join("\n\n");

/** In no text that is stored. */
const CUT = "\0";

/** What stands around that which a text tells agents, or some of them. */
export function partsBeside(text: string, names?: ReadonlyArray<string>): ReadonlyArray<string> {
  const left = replaceWritten(text, TAGS, (attributes) => {
    const to = attributes.get("to")?.trim() ?? "";
    return isToAgent({ to }) && names?.includes(to) !== false ? CUT : undefined;
  });
  return left === text
    ? [text]
    : left
        .split(CUT)
        .map((part) => part.trim())
        .filter((part) => part !== "");
}

export const withoutAnswers = (text: string, names?: ReadonlyArray<string>): string =>
  partsBeside(text, names).join("\n\n");

/** Whether some of it is for somebody in a service. */
export const isSentOut = (text: string, isWhole = true): boolean =>
  repliesIn(text, isWhole).some((one) => one._tag === "Reply" && one.to !== NOBODY && !isToAgent(one));
