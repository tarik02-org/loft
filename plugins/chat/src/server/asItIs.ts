import { showHidden } from "@loft/domain/hiddenText";
import * as Excerpt from "@loft/utils/Excerpt";

/** A row of backticks that a text does not have in it, so that nothing in there ends what they begin. */
const ticksAround = (text: string, fewest: number): string =>
  "`".repeat(Math.max(fewest - 1, ...Array.from(text.matchAll(/`+/g), ([ticks]) => ticks.length)) + 1);

/**
 * What is not Loft's own in a message of Loft, such as a name or a title: on one line and as code, in which no service
 * draws signs, or makes links, mentions and emoji of them. It also shows where that begins and ends.
 */
export const asItIs = (text: string): string => {
  const line = Excerpt.line(showHidden(text));
  const ticks = ticksAround(line, 1);
  // Those at an end would else be a part of the row.
  const space = /^`|`$/.test(line) ? " " : "";
  return line === "" ? "" : `${ticks}${space}${line}${space}${ticks}`;
};

/** The same for a text with lines of its own. */
export const linesAsTheyAre = (text: string): string => {
  const shown = showHidden(text);
  const fence = ticksAround(shown, 3);
  return `${fence}\n${shown}\n${fence}`;
};
