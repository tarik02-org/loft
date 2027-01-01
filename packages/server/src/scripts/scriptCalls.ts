import { callerOf } from "@loft/domain/CallId";
import type { CallId } from "@loft/domain/CallId";
import type { ToolCall } from "@loft/engine/Tool";
import * as JsonText from "@loft/utils/JsonText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { DONE, EMIT, SAY, STOP, STOPPABLE } from "./ScriptVm.ts";
import type { MadeCall } from "./ScriptVm.ts";

/** The script that makes a call; nothing if the agent makes it itself. */
export const scriptOf = ({ callId, inScript }: Pick<ToolCall, "callId" | "inScript">): CallId | undefined =>
  inScript ? callerOf(callId) : undefined;

const decodeStoppable = Schema.decodeUnknownOption(
  Schema.Tuple([Schema.Finite, Schema.String, Schema.Json, Schema.NullOr(Schema.Finite)]),
);
const decodeStop = Schema.decodeUnknownOption(Schema.Tuple([Schema.Finite]));
const isQuiet = Schema.is(Schema.Tuple([Schema.Json, Schema.Struct({ wake: Schema.Literal(false) })]));

interface ToolCalled {
  readonly name: string;
  readonly input: Schema.Json;
  /** By which it is stopped, and when it is by itself, in milliseconds since the epoch. */
  readonly tag?: number;
  readonly deadline?: number | null;
}
/** A value as it is told: a text as it is, and all else as JSON. */
export const inWords = (value: unknown): string => (typeof value === "string" ? value : JsonText.of(value));

/** The tool that a call is of, and with what. */
export const calledIn = ({ name, input }: Pick<MadeCall, "name" | "input">): ToolCalled =>
  name === STOPPABLE
    ? Option.match(decodeStoppable(input), {
        onNone: () => ({ name, input }),
        onSome: ([tag, tool, given, deadline]) => ({ name: tool, input: given, tag, deadline }),
      })
    : { name, input };

/** The call that another one stops, among those that were made. */
export const stoppedBy = (stop: MadeCall, made: Iterable<MadeCall>): MadeCall | undefined => {
  const tag = stop.name === STOP ? Option.getOrUndefined(decodeStop(stop.input))?.[0] : undefined;
  return tag === undefined
    ? undefined
    : [...made].find((call) => call.name === STOPPABLE && calledIn(call).tag === tag);
};

/** These take effect with the journal write, even at the very end of a script. */
export const isOutput = ({ name }: Pick<MadeCall, "name">): boolean => name === EMIT || name === SAY || name === DONE;

/** Whether a script waits for nothing that it answers, and nobody has to be told that it had no answer. */
export const isAside = (call: Pick<MadeCall, "name">): boolean => isOutput(call) || call.name === STOP;

const noWake = Schema.is(Schema.Tuple([Schema.Struct({ wake: Schema.Literal(false) })]));
export const finishesQuietly = (last: MadeCall | undefined): boolean => last?.name === DONE && noWake(last.input);

export interface Emitted {
  /** Of its call, by which it is told once. */
  readonly n: number;
  readonly text: string;
  /** Whether the agent is told of it, and not only the person. */
  readonly isTold: boolean;
}
/** What a script handed out, in the order in which it did. */
export const emittedIn = (
  calls: Iterable<MadeCall>,
  longest: number,
  hide: (text: string) => string,
): ReadonlyArray<Emitted> =>
  [...calls].flatMap(({ n, name, input }) => {
    if (name !== EMIT) {
      return [];
    }
    const value = Array.isArray(input) ? (input[0] ?? null) : null;
    return [{ n, text: Excerpt.counted(hide(inWords(value)), longest), isTold: !isQuiet(input) }];
  });
