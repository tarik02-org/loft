import type { CallId } from "@loft/domain/CallId";
import { LEFT_TOOL } from "@loft/domain/OwnTool";
import type * as Thread from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Plural from "@loft/utils/Plural";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";

import { nameOfLeft } from "../threads/outcomes.ts";

/** In characters, of what a call that goes on has printed: for a person, and for an agent that looks at it. */
export const LONGEST_SHOWN = 20_000;
/** In characters, of what one printed that has run for long. */
const LONGEST_END = 2000;
/** In characters, of a command that a script called. */
const LONGEST_COMMAND = 200;

/** How one is ended before it ends itself: who hears of it, and when. */
export type Ending =
  /** Its agent, at once. */
  | { readonly _tag: "Now" }
  /** Its agent, with the next message of a person. */
  | { readonly _tag: "Later" }
  /** The agent did it with this call, which says so. */
  | { readonly _tag: "ByAgent"; readonly callId: CallId };

/** What has become of a call. */
type CallState =
  /** Its agent waits for what it answers. */
  | { readonly _tag: "Awaited" }
  /** Its agent goes on without it, once that is written down. */
  | { readonly _tag: "Leaving"; readonly ending?: Ending }
  /** Its agent knows by this number that it goes on. */
  | { readonly _tag: "Left"; readonly n: number; readonly ending?: Ending }
  /** It is over. Of one that was left, what it came to is still to be written. */
  | { readonly _tag: "Ended"; readonly wasLeft: false; readonly ending?: Ending }
  | { readonly _tag: "Ended"; readonly wasLeft: true; readonly n?: number; readonly ending?: Ending };

/** A call of an agent that runs. */
export interface HeldCall {
  readonly callId: CallId;
  readonly name: string;
  readonly input: unknown;
  /** Whether its agent goes on without it for a message, also while it does not only wait. */
  readonly isLeavable: boolean;
  /** For the agent, once: what the call answers, or that it goes on. */
  readonly answer: Deferred.Deferred<string | Tool.ToolOutput, Tool.ToolFailure>;
  /** Its number, once it is written down that the agent went on; nothing if it could not be. */
  readonly kept: Deferred.Deferred<number | undefined>;
  readonly over: Deferred.Deferred<void>;
  readonly calls: () => ReadonlyArray<Thread.ScriptCall>;
  callLink?: NonNullable<Tool.ToolOutput["callLink"]>;
  state: CallState;
  colors?: Tool.CommandColors | undefined;
  output: string;
  /** How many characters it printed in all, as only the last of them are here. */
  printedInAll: number;
  /** What it printed after the last line that is complete. */
  unfinished: () => string;
  /** How many things it waits for that may take any time. */
  waits: number;
  /** When it began, in milliseconds since the epoch, and later by as long as it only waited. */
  since: number;
  /** What lets a server that stops end, where that has to wait for the call. */
  readonly holds: Set<() => void>;
  /** What of it prints nothing for long now, by the ID of the call. */
  readonly silences: Map<CallId, Tool.Silence>;
  /** Whether its agent has said that it is meant to be silent. */
  isMuted: boolean;
  /** Whether its thread is known to need the person for it. */
  needsPerson: boolean;
  fiber: Fiber.Fiber<string | Tool.ToolOutput, Tool.ToolFailure> | undefined;
  /** What it came to just before it was stopped. */
  cameTo: Tool.ToolOutput | undefined;
}

export const makeHeldCall = (
  call: Pick<HeldCall, "callId" | "name" | "input" | "isLeavable" | "since" | "calls">,
): HeldCall => ({
  ...call,
  answer: Deferred.makeUnsafe(),
  kept: Deferred.makeUnsafe(),
  over: Deferred.makeUnsafe(),
  state: { _tag: "Awaited" },
  output: "",
  printedInAll: 0,
  unfinished: () => "",
  waits: 0,
  holds: new Set(),
  silences: new Map(),
  isMuted: false,
  needsPerson: false,
  fiber: undefined,
  cameTo: undefined,
});

/** Whether nobody is to hear of a silence. What waits for a person is told of all the same. */
export const isMeant = ({ isMuted }: Pick<HeldCall, "isMuted">, { isInteractive }: Tool.Silence): boolean =>
  isMuted && !isInteractive;

/** Whether its agent went on without it. */
export const isLeft = ({ state }: Pick<HeldCall, "state">): boolean =>
  state._tag === "Ended" ? state.wasLeft : state._tag !== "Awaited";
export const mayLeave = ({ isLeavable, waits }: Pick<HeldCall, "isLeavable" | "waits">): boolean =>
  isLeavable || waits > 0;
/** How somebody ended it, if anybody did. An agent that waits for one ends it with itself. */
export const endingOf = ({ state }: Pick<HeldCall, "state">): Ending | undefined =>
  state._tag === "Awaited" ? undefined : state.ending;
export const awaitsOutcome = (one: HeldCall | undefined): boolean => {
  const ending = one && endingOf(one);
  return ending === undefined || ending._tag === "Now";
};

/**
 * The first who ends one says who hears of it. An agent ends none that is over: it would be told that nothing more
 * comes, and what the call came to would reach nobody.
 */
export const endBy = (one: HeldCall, ending: Ending): void => {
  if (one.state._tag === "Ended" && ending._tag === "ByAgent") {
    return;
  }
  if (one.state._tag !== "Awaited" && one.state.ending === undefined) {
    one.state = { ...one.state, ending };
  }
};

export const TIME_TO_STOP = Duration.seconds(5);

/** Requests interruption and waits only briefly for cleanup and the recorded outcome. */
export const endCall = Effect.fnUntraced(function* (one: HeldCall, ending: Ending) {
  endBy(one, ending);
  const stop = one.fiber === undefined ? Effect.void : Fiber.interrupt(one.fiber);
  return Option.isSome(yield* Effect.timeoutOption(Effect.andThen(stop, Deferred.await(one.over)), TIME_TO_STOP));
});

/** What it printed until now, with the line that has no end yet. */
export const outputUntilNow = ({ output, unfinished }: Pick<HeldCall, "output" | "unfinished">): string =>
  `${output}${unfinished()}`;
/** The end of that, for its agent. */
const endOfOutput = (one: Pick<HeldCall, "output" | "printedInAll" | "unfinished">): string =>
  TerminalText.tail(outputUntilNow(one), "", { of: one.printedInAll + one.unfinished().length }).trimEnd();

/** Its agent goes on without it, which is still to be written down. */
export const beginLeaving = (one: HeldCall): void => {
  one.state = { _tag: "Leaving" };
};
/** Its agent went on without it in a process before this one. */
export const takeUpAs = (one: HeldCall, n: number): void => {
  one.state = { _tag: "Left", n };
};
/** It is written down that its agent goes on. It may be over by then. */
export const keepAs = (one: HeldCall, n: number): void => {
  if (one.state._tag === "Leaving") {
    one.state = { ...one.state, _tag: "Left", n };
  } else if (one.state._tag === "Ended" && one.state.wasLeft) {
    one.state = { ...one.state, n };
  }
};
/** The number that its agent knows it by, if it went on without it. */
export const numberOf = ({ state }: Pick<HeldCall, "state">): number | undefined =>
  state._tag === "Left" || (state._tag === "Ended" && state.wasLeft) ? state.n : undefined;

/** It is over. One that was not interrupted has ended by itself, though its agent was just about to stop it. */
export const hasEnded = (one: HeldCall, wasInterrupted: boolean): void => {
  const [n, wanted] = [numberOf(one), endingOf(one)];
  const ending = wanted?._tag === "ByAgent" && !wasInterrupted ? undefined : wanted;
  const how = ending === undefined ? {} : { ending };
  one.state = isLeft(one)
    ? { _tag: "Ended", wasLeft: true, ...(n === undefined ? {} : { n }), ...how }
    : { _tag: "Ended", wasLeft: false, ...how };
};

export type HeldExit = Exit.Exit<string | Tool.ToolOutput, Tool.ToolFailure>;
/** How a call ended. What it came to just before it was stopped counts. */
export const cameTo = (one: HeldCall, exit: HeldExit): HeldExit =>
  one.cameTo === undefined ? exit : Exit.succeed(one.cameTo);

/** What a call came to that the agent went on without. */
export const outcomeOf = (one: HeldCall, exit: HeldExit) => {
  if (Exit.isSuccess(exit)) {
    // Its images were kept for the person, and go to the agent from there.
    const { text, images: _images, isQuiet: _isQuiet, value: _value, ...facts } = Tool.outputOf(exit.value);
    return { state: "done" as const, text, ...facts };
  }
  if (endingOf(one) !== undefined && Cause.hasInterrupts(exit.cause)) {
    return { state: "stopped" as const, text: endOfOutput(one) };
  }
  const failure = Cause.findErrorOption(exit.cause);
  return { state: "failed" as const, ...Tool.outputOf(failure._tag === "Some" ? failure.value : Tool.BROKE) };
};

const MEANT =
  "If it is meant to be silent, such as a server, that is nothing to tell the person, neither in an answer nor beside other work";

/** The same of one that asks something, which is the last that it printed. */
const askingText = (call: string, command: string | undefined, question: Tool.Question, nth: 1 | 2): string =>
  [
    command === undefined
      ? `${call} waits for an answer to what it asks at its terminal.`
      : `A command that ${call} has called waits for an answer to what it asks at its terminal: ${command}\nThe rest of the script may wait for it.`,
    "It goes on once somebody types that. The person is shown that it waits for them, and passwords and whom to trust are theirs to say.",
    question.instead !== undefined
      ? `Stop it with \`${LEFT_TOOL}\`. ${question.instead}`
      : question.loginAt === undefined
        ? `If it can be run so that it does not ask, stop it with \`${LEFT_TOOL}\` and do that. Else tell them what it needs.`
        : `Git wants a login there, and Loft has no account for that which you may use: stop it with \`${LEFT_TOOL}\` and give the command a login if \`list_credentials\` has one. Else tell them what it needs.`,
    nth === 1
      ? "You are told once more in an hour if nobody has answered by then."
      : "You are not told of this again: decide now whether to wait any longer.",
  ].join(" ");

/** What an agent is told of a call that has printed nothing for long, or that has called a command which has not. */
export const silentText = (
  { callId }: Pick<HeldCall, "callId">,
  n: number,
  { command, since, printed: end, isInteractive, question, ...silent }: Tool.Silence,
  { now, nth }: { readonly now: number; readonly nth: 1 | 2 },
): string => {
  const call = nameOfLeft(n);
  const long = Plural.count(Math.floor((now - since) / 60_000), "minute");
  const isInside = silent.callId !== callId;
  const inside = Excerpt.start(Excerpt.line(command), LONGEST_COMMAND);
  if (question !== undefined) {
    return `${askingText(call, isInside ? inside : undefined, question, nth)}\nThis is the last that it printed:\n${end}`;
  }
  return [
    [
      isInside
        ? `A command that ${call} has called printed nothing for ${long}: ${inside}\nThe rest of the script may wait for it.`
        : `${call} printed nothing for ${long}.`,
      isInteractive
        ? "It reads what is typed, and the person is shown that it waits for them. Type it yourself with `type_in_terminal` if you can. Else tell them what it needs, if they cannot know."
        : "It may only take long, or wait for what nobody gives it, such as an answer to a question, or a key in a pager or an editor.",
      `${nth === 1 ? "It goes on: decide whether to wait for it. You are told once more in an hour if it prints nothing until then." : "It still goes on, and you are not told of this again: decide now whether anything can still come of it."} \`${LEFT_TOOL}\` shows how far ${call} is, or stops it${isInside ? " with all that it called" : ""}.`,
      ...(isInteractive ? [] : [nth === 1 ? `${MEANT}: \`mute\` it there, and you are not told again.` : `${MEANT}.`]),
    ].join(" "),
    end.trim() === "" ? "Until now it has printed nothing at all." : `This is the last that it printed:\n${end}`,
  ].join("\n");
};

/** What an agent is told in the place of a result of one that it goes on without as it is silent. */
export const leftSilentText = (one: Pick<HeldCall, "callId">, n: number, silence: Tool.Silence, now: number): string =>
  [
    `This goes on beside you as ${nameOfLeft(n)}, and has not ended. What it comes to is sent to you by itself, also after you have ended your turn. Do not make the call again.`,
    silentText(one, n, silence, { now, nth: 1 }),
  ].join("\n");

/**
 * What an agent is told in the place of a result of one that it has waited for long enough. It has the time to do
 * something else, or to rest until it is woken: what never ends would hold it for good.
 */
export const leftLongText = (
  one: Pick<HeldCall, "since" | "output" | "printedInAll" | "unfinished" | "calls">,
  n: number,
  now: number,
): string => {
  const call = nameOfLeft(n);
  return [
    `This goes on beside you as ${call}: it has run for ${Plural.count(Math.floor((now - one.since) / 60_000), "minute")}, and has not ended. What it comes to is sent to you by itself, also after you have ended your turn. Do not make the call again, and do not wait or ask for it: if you can do nothing without it, end your turn with a word on what you wait for.`,
    `If it does not end by itself, such as a server, go on with what you need it for. \`${LEFT_TOOL}\` shows how far it is, or stops it.`,
    `This is the last of it:\n${Excerpt.end(printed(one), LONGEST_END)}`,
  ].join("\n");
};

/** What an agent is told in the place of a result. */
export const leftText = (n: number, { waits = 0, isInBackground = false } = {}) => {
  const call = nameOfLeft(n);
  return [
    `This goes on beside you as ${call}, and has not ended${waits > 0 ? ": it waits for something, such as the person's answer to what it asks" : ""}.${isInBackground ? "" : " A message was sent to you, and comes next."}`,
    `What ${call} comes to is sent to you by itself, also after you have ended your turn. Do not make the call again, and do not wait or ask for it. \`${LEFT_TOOL}\` shows how far it is, or stops it.`,
  ].join(" ");
};

/** What there is of one that goes on, for an agent that looks. */
export const printed = (one: Pick<HeldCall, "output" | "printedInAll" | "unfinished" | "calls">) =>
  [
    ...one.calls().map(({ name, input, state }) => `[${state}] ${name} ${input}`),
    ...(outputUntilNow(one).trim() === "" ? [] : [endOfOutput(one)]),
  ].join("\n") || "(nothing yet)";
