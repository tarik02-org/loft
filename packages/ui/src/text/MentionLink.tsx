import { isAttached, piecesOf } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { mentionedId } from "@loft/domain/mentionTags";
import { useContext } from "react";

import {
  AttachedContext,
  CalledContext,
  CitationContext,
  MentionChip,
  OpenMentionContext,
} from "#/text/MentionChip.tsx";
import { OPENS } from "#/text/opens.ts";

/** Something of Loft in a text, which leads to it. */
export function MentionLink({ mention }: { readonly mention: Mention }) {
  const openMention = useContext(OpenMentionContext);
  const renderCitation = useContext(CitationContext);
  const renderCalled = useContext(CalledContext);
  const renderAttached = useContext(AttachedContext);
  const called = mentionedId(mention);
  if (isAttached(mention)) {
    return renderAttached(mention);
  }
  if (mention.plugin === undefined && mention.kind === "message") {
    return renderCitation(mention);
  }
  if (called !== undefined) {
    return renderCalled(called);
  }
  return (
    <MentionChip
      {...OPENS}
      mention={mention}
      onClick={() => {
        openMention?.(mention);
      }}
    />
  );
}

/** A text that is shown as it was written, but for what it speaks of. */
export const WithMentions = ({ text }: { readonly text: string }) =>
  piecesOf(text).map(({ text: piece, mention }, at) =>
    // oxlint-disable-next-line react/no-array-index-key -- The pieces of a text have nothing but their order.
    mention === undefined ? piece : <MentionLink key={at} mention={mention} />,
  );
