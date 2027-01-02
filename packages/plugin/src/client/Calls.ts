import type { ToolCall } from "@loft/domain/Thread";
import type { CallKind } from "@loft/domain/ThreadView";

import { Opening } from "../Opening.ts";

/** Of those that the rows of a thread have. */
export type CallIcon =
  | "book"
  | "circle-dot"
  | "eye"
  | "git-pull-request"
  | "globe"
  | "messages"
  | "plug"
  | "square-pen"
  | "terminal"
  | "wrench";

/** How a call stands: `stopped` by a person or the agent. */
export type CallStatus = "running" | "done" | "failed" | "stopped";

export interface ShownCall {
  readonly call: ToolCall;
  readonly status: CallStatus;
}

/** What a row says of a call. Nothing while the arguments do not say what it is about: then it has the tool's name. */
export type CallLabel = (shown: ShownCall) => string | undefined;

export type CallVerbs = Readonly<Record<CallStatus, string>>;

/** `callVerbs("Reading", "Read", "Did not read", "reading")` */
export const callVerbs = (running: string, done: string, failed: string, stopped?: string): CallVerbs => ({
  running,
  done,
  failed,
  stopped: stopped === undefined ? "Stopped ·" : `Stopped · ${stopped}`,
});

/** What the agent did, and with what, as far as the call says that. */
export const callLabel =
  (verbs: CallVerbs, what: (call: ShownCall["call"]) => string | undefined): CallLabel =>
  ({ call, status }) => {
    const about = what(call);
    return about === undefined ? undefined : `${verbs[status]} ${about}`;
  };

/** An argument, if it is a text. */
export const textIn = ({ arguments: given }: ShownCall["call"], name: string): string | undefined => {
  const value = given[name];
  return typeof value === "string" ? value : undefined;
};

/** How the calls of a plugin's tools look in a thread, or of some that are about the same. */
export interface CallLooks {
  readonly icon: CallIcon;
  /** What the calls are for: by that a person chooses what of an agent's work is in sight. */
  readonly kind: CallKind;
  /** The same of those that are for something else, by their names. */
  readonly kinds?: Readonly<Record<string, CallKind>>;
  /** What a line says that stands for several of them and for other work: `Used its notes 3 times`. */
  readonly together: (count: number) => string;
  /** Tools whose `code` is JavaScript, with what to show above it. */
  readonly scripts?: Readonly<Record<string, (call: ToolCall) => ReadonlyArray<string>>>;
  /**
   * Whether a call that is done stands by itself, whatever is folded around it: for what the person should see without
   * opening anything, which is rare.
   */
  readonly byItself?: Readonly<Record<string, (call: ToolCall) => boolean>>;
  /** By the names that agents call the tools by, such as `notes__add`, or `notes_add` with `areNamedPlainly`. */
  readonly labels: Readonly<Record<string, CallLabel>>;
}

/** How calls of the plugin's tools look in a thread. Without it, they have the names of the tools. */
export class Calls extends Opening<Calls, CallLooks>()("@loft/plugin/client/Calls") {}
