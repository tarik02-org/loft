import type { ToolCall } from "@loft/domain/Thread";
import { isApart, KINDS, WITH_CONTENT } from "@loft/domain/ThreadView";
import type { CallKind, Content, Group, ThreadLook, ThreadView } from "@loft/domain/ThreadView";

import type { Work } from "#/timeline/row.ts";
import { callKindOf } from "#/timeline/toolLabels.ts";

// What a person wants to see of what an agent did.

/** What something is that an agent did: a call by its kind, or a thought, or what it said on the way. */
export type Deed = CallKind | "thinking" | "words";

export const groupOf = (deed: Deed): Group => (deed === "thinking" || deed === "words" ? deed : KINDS[deed]);
export const deedOf = ({ content }: Work): Deed => (content._tag === "Thought" ? "thinking" : callKindOf(content.call));
export const deedOfCall = (call: ToolCall): Deed => callKindOf(call);

/** What becomes of one. */
export interface Sight {
  /** It is behind the line of its turn, also while the rest is not. */
  readonly isOff: boolean;
  /** It is in sight also once its turn is folded. */
  readonly isKept: boolean;
  /** When what it has in it is there without a press. */
  readonly content: Content;
}

function sightIn(view: ThreadView, deed: Deed): Sight {
  const group = groupOf(deed);
  const withContent = WITH_CONTENT.find((one) => one === group);
  const content = withContent === undefined ? "never" : view[`content.${withContent}`];
  const word = deed === "thinking" || deed === "words" || !isApart(deed) ? "group" : view[`only.${deed}`];
  const isShown = view[`shows.${group}`];
  return word === "group"
    ? { isOff: !isShown, isKept: isShown && content === "always", content }
    : { isOff: word === "folded", isKept: word === "shown", content };
}

/** A thread has thousands of calls, and few kinds of them. */
const sights = new WeakMap<ThreadView, Map<Deed, Sight>>();
export function sightOf(view: ThreadView, deed: Deed): Sight {
  const known = sights.get(view) ?? new Map<Deed, Sight>();
  sights.set(view, known);
  const sight = known.get(deed) ?? sightIn(view, deed);
  known.set(deed, sight);
  return sight;
}

/** Whether what it has in it is there without a press. `now` is the turn that goes on, with its latest step. */
export function opensByItself({ isOff, content }: Sight, work: Work, now: ThreadLook["now"]): boolean {
  if (isOff || content === "active") {
    return !isOff && work.id === now?.step;
  }
  if (work.status === "running" && work.content._tag === "Call") {
    return false;
  }
  return content === "always" || (content === "turn" && now !== undefined);
}
