import * as Excerpt from "@loft/utils/Excerpt";

/**
 * What a person does not see but a model reads: controls, marks that turn the direction of text, characters without a
 * width or an ink, tags and variation selectors that can spell a hidden text. A joiner between letters or emoji and the
 * selector after an emoji are how those are written, so only stray ones count.
 */
const HIDDEN = new RegExp(
  [
    String.raw`[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]`,
    String.raw`\r(?!\n)`,
    String.raw`[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B\u200E\u200F\u202A-\u202E\u2028\u2029]`,
    String.raw`[\u2060-\u206F\u3164\uFE00-\uFE0E\uFEFF\uFFA0\uFFF0-\uFFFB\u{E0000}-\u{E0FFF}]`,
    String.raw`(?<![\p{Emoji}\u20E3])\uFE0F`,
    String.raw`(?<![\p{L}\p{M}\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])[\u200C\u200D]`,
  ].join("|"),
  "gu",
);

const codeOf = (character: string) =>
  `⟨U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}⟩`;

/** The text with a sign such as `⟨U+200B⟩` in the place of each hidden character. */
export const showHidden = (text: string): string => text.replace(HIDDEN, codeOf);

/** The text without them. */
export const withoutHidden = (text: string): string => text.replace(HIDDEN, "");

/** The lines that have some, counted from one. */
export const linesWithHidden = (text: string): ReadonlyArray<number> =>
  text.split(/\r?\n/).flatMap((line, index) => (withoutHidden(line) === line ? [] : [index + 1]));

const LONGEST_NAME = 60;
/**
 * What somebody or something that nobody has allowed yet calls itself, so that it stays one name beside Loft's own words:
 * on one line, cut, and without quotes, which would seem to end it. Of marks on a letter two are left, as many of them
 * grow over the lines around.
 */
export const strangersName = (said: string): string =>
  Excerpt.clip(
    withoutHidden(said.replaceAll(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " "))
      // The joiners that are left are within an emoji or a word.
      .replaceAll(/(?:(?![\u200C\u200D])\p{C}|[\p{Z}\s"“”„«»])+/gu, " ")
      .replaceAll(/(\p{M}{2})\p{M}+/gu, "$1")
      .trim(),
    LONGEST_NAME,
  );
