import { setOff, strangersData } from "@loft/domain/setOff";

export interface Outside {
  /** What it is, in the plugin's own words: `The description of PROJ-12`. */
  readonly what: string;
  readonly text: string;
}

/**
 * Words from outside as an agent may read them: an issue, a page, a name that a stranger chose. Each line is marked, so
 * no text can pretend that the quotation is over, also not where it is cut, and what is hidden in it is shown. The same
 * words are always quoted the same, so nothing is taken for news that is none.
 */
export const outside = ({ what, text }: Outside): string =>
  [`${what}. ${strangersData("It")}`, setOff(text.trim())].join("\n");
