import type { ToolCall } from "@loft/domain/Thread";
import { APART, GROUPS, isApart, KINDS, WITH_CONTENT } from "@loft/domain/ThreadView";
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
interface Sight {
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

const whole = new WeakMap<ThreadView, boolean>();
/** Whether there is nothing that a person does not want to see. */
export function showsAll(view: ThreadView): boolean {
  const known =
    whole.get(view) ??
    (GROUPS.every((group) => view[`shows.${group}`]) && APART.every((kind) => view[`only.${kind}`] !== "folded"));
  whole.set(view, known);
  return known;
}

/** Whether what it has in it is there without a press. `now` is the turn that goes on, with its latest step. */
export function opensByItself(view: ThreadView, work: Work, now: ThreadLook["now"]): boolean {
  const { isOff, content } = sightOf(view, deedOf(work));
  if (isOff || content === "active") {
    return !isOff && work.id === now?.step;
  }
  if (work.status === "running" && work.content._tag === "Call") {
    return false;
  }
  return content === "always" || (content === "turn" && now !== undefined);
}

/** Whether it has a line of its own among others that are one. */
export const standsAlone = (view: ThreadView, work: Work, now: ThreadLook["now"]): boolean =>
  sightOf(view, deedOf(work)).isKept || opensByItself(view, work, now);
