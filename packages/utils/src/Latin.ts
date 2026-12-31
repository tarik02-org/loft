// Names in Latin letters, as people type them on another keyboard: "сільпо" is "silpo".

/**
 * Ukrainian as Ukraine writes it, by the resolution of its government no. 55 of 2010, as far as other languages with
 * these letters are written in another way.
 */
export const UKRAINIAN: ReadonlyArray<[string, string]> = [
  ["зг", "zgh"],
  ["г", "h"],
  ["є", "ie"],
  ["и", "y"],
  ["ї", "i"],
  ["й", "i"],
  ["щ", "shch"],
  ["ю", "iu"],
  ["я", "ia"],
];
/** The same at the beginning of a word. */
export const BEGINNINGS: ReadonlyMap<string, string> = new Map([
  ["є", "ye"],
  ["ї", "yi"],
  ["й", "y"],
  ["ю", "yu"],
  ["я", "ya"],
]);

/** With the letters that all write alike, and those of Russian and Belarusian that Ukrainian has not. */
const LETTERS: ReadonlyMap<string, string> = new Map([
  ...UKRAINIAN,
  ...Object.entries({
    а: "a",
    б: "b",
    в: "v",
    ґ: "g",
    д: "d",
    е: "e",
    ж: "zh",
    з: "z",
    і: "i",
    к: "k",
    л: "l",
    м: "m",
    н: "n",
    о: "o",
    п: "p",
    р: "r",
    с: "s",
    т: "t",
    у: "u",
    ф: "f",
    х: "kh",
    ц: "ts",
    ч: "ch",
    ш: "sh",
    ь: "",
    ё: "e",
    ў: "u",
    ъ: "",
    ы: "y",
    э: "e",
  }),
]);

/** A letter with its marks, two that are written as one, or any other sign. */
const SIGNS = /зг|\P{M}\p{M}*|\p{M}+/gu;
const LETTER = /\p{L}/u;
const APOSTROPHE = /^['‘’ʼ]$/;

export interface Written {
  /** In small letters. What is in no alphabet that is known here stays. */
  readonly text: string;
  /** For each place in that, where the letter begins that it was written for, and at the end, how long the original is. */
  readonly places: ReadonlyArray<number>;
}

/** Whether a text is the same in Latin letters but for its case, so that it need not be written. */
export const isPlain = (text: string): boolean => /^[ -&(-~\s]*$/.test(text);

/** A text in Latin letters, without the accents, the soft sign and apostrophes. */
export function written(text: string): Written {
  const places: number[] = [];
  let latin = "";
  let isWithin = false;
  for (const { 0: sign, index } of text.toLowerCase().matchAll(SIGNS)) {
    const one = sign.normalize("NFC");
    const own =
      (isWithin ? undefined : BEGINNINGS.get(one)) ??
      LETTERS.get(one) ??
      (APOSTROPHE.test(one) ? "" : one.normalize("NFD").replaceAll(/\p{M}/gu, ""));
    latin += own;
    places.push(...Array.from({ length: own.length }, () => index));
    isWithin = APOSTROPHE.test(one) ? isWithin : LETTER.test(one);
  }
  return { text: latin, places: [...places, text.length] };
}

/** Lists look through the same names with each letter that is typed. */
const MOST_KEPT = 5000;
const kept = new Map<string, string>();
export function of(text: string): string {
  const before = kept.get(text);
  if (before !== undefined) {
    return before;
  }
  if (kept.size >= MOST_KEPT) {
    kept.clear();
  }
  const latin = written(text).text;
  kept.set(text, latin);
  return latin;
}
