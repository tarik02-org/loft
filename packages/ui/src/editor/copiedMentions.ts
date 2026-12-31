import { isAttached, renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { Fragment, Slice } from "@tiptap/pm/model";
import type { Node } from "@tiptap/pm/model";

import { labelIn, MENTION, mentionIn } from "@loft/domain/writtenNode";

/** A file or a capture that does not come along. The title of a capture would seem to be the person's words. */
export const attachedInWords = ({ kind, label }: Mention): string => (kind === "capture" ? "[capture]" : label);

/**
 * What a mention is in words: the link that it is sent as, which hides nothing, or only its name. A link to a file of
 * another message leads nowhere.
 */
const inWords = (node: Node): string => {
  const mention = mentionIn(node.attrs);
  return mention === undefined
    ? labelIn(node.attrs)
    : isAttached(mention)
      ? attachedInWords(mention)
      : renderMention(mention);
};

/** Whether something is called what Loft calls it. The app knows. */
type IsCalledSo = (mention: Mention) => boolean;

/**
 * Knows the mentions that were copied or dragged here. Any page can put one on the clipboard, and call it what it likes,
 * so only these are mentions again where they are pasted, and those that are called what Loft calls them: they may be from
 * another window. The others become their links, as words: a person sees what they are of, and they are sent as the same.
 */
function makeCopiedMentions() {
  const known = new Set<string>();
  const counts = (mention: Mention, isCalledSo: IsCalledSo): boolean =>
    (!isAttached(mention) && known.has(renderMention(mention))) || isCalledSo(mention);
  const pasted = (fragment: Fragment, isCalledSo: IsCalledSo): Fragment =>
    Fragment.from(
      fragment.content.flatMap((node) => {
        if (node.type.name !== MENTION) {
          return [node.isLeaf ? node : node.copy(pasted(node.content, isCalledSo))];
        }
        const words = inWords(node);
        const mention = mentionIn(node.attrs);
        return mention !== undefined && counts(mention, isCalledSo)
          ? [node]
          : words === ""
            ? []
            : [node.type.schema.text(words, node.marks)];
      }),
    );
  /** With files by the names that other windows find them by. */
  const sent = (fragment: Fragment, nameOf: (id: string) => string): Fragment =>
    Fragment.from(
      fragment.content.map((node) => {
        const mention = node.type.name === MENTION ? mentionIn(node.attrs) : undefined;
        return mention !== undefined && isAttached(mention)
          ? node.type.create({ ...node.attrs, id: nameOf(mention.id) }, null, node.marks)
          : node.isLeaf
            ? node
            : node.copy(sent(node.content, nameOf));
      }),
    );
  return {
    copied: (whole: Slice, nameOf: (id: string) => string): Slice => {
      const slice = new Slice(sent(whole.content, nameOf), whole.openStart, whole.openEnd);
      slice.content.descendants((node) => {
        if (node.type.name === MENTION && mentionIn(node.attrs) !== undefined) {
          known.add(inWords(node));
        }
      });
      return slice;
    },
    pasted: (slice: Slice, isCalledSo: IsCalledSo): Slice =>
      new Slice(pasted(slice.content, isCalledSo), slice.openStart, slice.openEnd),
    /** Whether one is a mention again where it is pasted. */
    counts,
  };
}
export const copiedMentions = makeCopiedMentions();
