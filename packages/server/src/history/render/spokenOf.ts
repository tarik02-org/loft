import type { Attachment, AttachmentId } from "@loft/domain/Attachment";
import type { Capture } from "@loft/domain/Capture";
import type { Citation } from "@loft/domain/Citation";
import { strangersName } from "@loft/domain/hiddenText";
import { isAttached, mentionsIn, replaceAllMentions } from "@loft/domain/Mention";

interface Along {
  readonly attachments?: ReadonlyArray<Pick<Attachment, "id" | "name">>;
  readonly captures?: ReadonlyArray<Pick<Capture, "id">>;
}
type Words = Pick<Citation, "words" | "spokenOf">;

/**
 * Where a text speaks of a file or a capture that came with it, as its agent reads it: `[attachment 2: shot.png]`, by the
 * `number` that it has in the list below. A capture has only that, as a stranger may have written its title.
 */
export function speaksOf(
  texts: ReadonlyArray<string>,
  { attachments = [], captures = [] }: Along,
  cited: ReadonlyArray<Words> = [],
) {
  const signs = new Map<string, string>([
    ...attachments.map(
      ({ id, name }, index) =>
        [`attachment ${id}`, `[attachment ${index + 1}: ${strangersName(name).replaceAll(/[[\]]/g, "")}]`] as const,
    ),
    ...captures.flatMap(({ id }, index) =>
      id === undefined ? [] : [[`capture ${id}`, `[capture ${index + 1}]`] as const],
    ),
  ]);
  return {
    /** Whether they speak of any, so that the lists need numbers. */
    isAny: [
      ...texts.flatMap((text) => mentionsIn(text).filter(isAttached)),
      ...cited.flatMap(({ spokenOf = [] }) => spokenOf),
    ].some(({ kind, id }) => signs.has(`${kind} ${id}`)),
    numbered: (text: string): string =>
      replaceAllMentions(text, (mention, link) =>
        isAttached(mention)
          ? // The title of one that did not come would be left.
            (signs.get(`${mention.kind} ${mention.id}`) ?? (mention.kind === "capture" ? "[capture]" : link))
          : link,
      ),
    /** The same of words that were handed on, which have only names. */
    ofCited: <One extends Words>(citation: One): One => ({
      ...citation,
      words: (citation.spokenOf ?? []).reduceRight(
        (words, { kind, id, start, end }) =>
          `${words.slice(0, start)}${signs.get(`${kind} ${id}`) ?? (kind === "capture" ? "[capture]" : words.slice(start, end))}${words.slice(end)}`,
        citation.words,
      ),
    }),
  };
}

/** Which of the images that a model is shown with a message each file is, counted from one. */
export type ImageNumbers = ReadonlyMap<AttachmentId, number>;
export const imageNumbers = (shown: ReadonlyArray<{ readonly id: AttachmentId }>): ImageNumbers =>
  new Map(shown.map(({ id }, index) => [id, index + 1]));
