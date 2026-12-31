import * as SearchWords from "@loft/utils/SearchWords";

/** One of all that match, by its line and which one it is there. */
export interface Match {
  readonly line: number;
  readonly nth: number;
}

/** All in a text that is shown line by line. */
export const matchesIn = (text: string, phrase: string): ReadonlyArray<Match> =>
  text
    .split("\n")
    .flatMap((line, index) => SearchWords.occurrencesIn(line, [phrase]).map((_, nth) => ({ line: index + 1, nth })));

/** The first one from a line on, or else the first of all. */
export const firstFrom = (matches: ReadonlyArray<Match>, from: number) =>
  Math.max(
    0,
    matches.findIndex(({ line }) => line >= from),
  );
