import type { MessageDraft } from "#/message/drafts.ts";

const changedIn = <One extends { readonly key: string }>(
  all: ReadonlyArray<One> = [],
  key: string,
  to: { readonly comment: string } | undefined,
) => all.flatMap((one) => (one.key !== key ? [one] : to === undefined ? [] : [{ ...one, ...to }]));

/** With something else said of what a message quotes, words or lines, or without it if there is nothing. */
export const withQuoted = (
  draft: MessageDraft,
  key: string,
  to: { readonly comment: string } | undefined,
): MessageDraft => ({
  ...draft,
  citations: changedIn(draft.citations, key, to),
  lineComments: changedIn(draft.lineComments, key, to),
});
