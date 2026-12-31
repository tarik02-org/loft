import slugify from "@sindresorhus/slugify";

import { BEGINNINGS, UKRAINIAN } from "./Latin.ts";

/** What `UKRAINIAN` cannot say, as it knows letters but not where they are. */
const withBeginnings = (text: string): string =>
  text
    .normalize("NFC")
    .toLowerCase()
    .replaceAll(/(?<=\p{Script=Cyrillic})['’ʼ](?=\p{Script=Cyrillic})/gu, "")
    .replaceAll(/(?<!\p{L})[єїйюя]/gu, (letter) => BEGINNINGS.get(letter) ?? letter);

/**
 * A name of small letters, digits and hyphens, as close to a text as these allow: letters of other alphabets are written
 * with those of English. It may be empty. One that is such a name already stays as it is.
 */
export const of = (text: string, longest = 64): string =>
  slugify(withBeginnings(text), { decamelize: false, customReplacements: [...UKRAINIAN] })
    .slice(0, longest)
    .replace(/-$/, "");
