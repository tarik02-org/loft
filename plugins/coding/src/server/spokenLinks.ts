import { mentionHref, mentionsIn } from "@loft/domain/Mention";
import type { ItemContent, OutcomeItem } from "@loft/domain/Thread";
import type { Projection } from "@loft/plugin/server/Projection";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";

import { NOTICE } from "../Notice.ts";
import { subjectOf } from "./tools/answer.ts";

/** So that a pasted list does not count as a conversation about all that is in it. */
const MOST = 50;
/** Longer ones would not fit into an index, and are none of ours. */
const LONGEST = 1000;

const PAGES = /https?:\/\/[^\s<>"'`\\|]+/g;
/** What stands behind an address in a text, and is no part of it. */
const BEHIND = /[).,:;!?\]*_]+$/;
/** All of them have a number at the end of a name: `/pull/12`, `/browse/ABC-12`. */
const NUMBERED = /[/-]\d+(?:\/|$)/;

/** How our tools begin. */
const OURS = /^(?:pulls|issues)__/;

/** The page without what leads to a place in it, if it may be one of a pull request or an issue. */
const pageOf = (address: string): ReadonlyArray<string> => {
  const url = URL.parse(address);
  return url !== null && NUMBERED.test(url.pathname) ? [`${url.origin}${url.pathname}`] : [];
};

const inText = (text: string): ReadonlyArray<string> => [
  ...mentionsIn(text).flatMap((mention) => (mention.plugin === "coding" ? [mentionHref(mention)] : [])),
  ...[...text.matchAll(PAGES)].flatMap(([address]) => pageOf(address.replace(BEHIND, ""))),
];
const inAnswer = (name: string, answer: string | undefined) => {
  const url = OURS.test(name) ? subjectOf(answer ?? "") : undefined;
  return url === undefined ? [] : pageOf(url);
};

const inCall = ({ name, text, calls = [] }: Pick<OutcomeItem, "name" | "text" | "calls">) => [
  ...inAnswer(name, text),
  ...calls.flatMap((one) => inAnswer(one.name, one.output)),
];

type Kind = ItemContent["_tag"];
type Links<Of> = ((content: Of) => ReadonlyArray<string>) | null;
/** Where links are in each kind of item; `null` where nobody looks for any. */
const LINKS = {
  User: ({ text }) => inText(text),
  Assistant: ({ text }) => inText(text),
  ToolResult: (result) => (result.isError ? [] : inCall(result)),
  Outcome: (outcome) => (outcome.state === "done" ? inCall(outcome) : []),
  Plugin: (item) =>
    item.kind === NOTICE.id
      ? Option.match(NOTICE.read(item), { onNone: () => [], onSome: ({ url }) => pageOf(url) })
      : [],
  Wake: null,
  Report: null,
  Restart: null,
  Compaction: null,
  Choice: null,
  Environment: null,
  Handover: null,
  Failure: null,
  Instructions: null,
} satisfies { readonly [Of in Kind]: Links<Extract<ItemContent, { readonly _tag: Of }>> };

/** Of the items that `spokenLinks` finds anything in, so that all of these come to it. */
export const SPOKEN_KINDS: Projection["kinds"] = Struct.keys(LINKS).flatMap((kind) =>
  LINKS[kind] === null ? [] : [kind === "Plugin" ? NOTICE.id : kind],
);

const linksOf = (content: ItemContent): ReadonlyArray<string> => {
  // SAFETY: what is there for a kind takes items of that kind.
  const find = LINKS[content._tag] as Links<ItemContent>;
  return find === null ? [] : find(content);
};

/**
 * What may be pull requests and issues in an item: links that a message has, and what tools of ours were about. Which
 * hosts there are is not looked at, as accounts come and go, and an item is read once.
 */
export const spokenLinks = (content: ItemContent): ReadonlyArray<string> =>
  [...new Set(linksOf(content))].filter(({ length }) => length <= LONGEST).slice(0, MOST);
