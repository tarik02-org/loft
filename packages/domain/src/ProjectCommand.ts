import * as Schema from "effect/Schema";

/**
 * A command that a project has for other programs, in a file of its folders: a message, with places for what is written
 * behind the command. Loft offers it for any model.
 */
export const ProjectCommand = Schema.Struct({
  /** What is typed for it, behind the `/`. */
  word: Schema.String,
  about: Schema.String,
  /** What may stand behind it, in the words of who wrote it; empty if they have not said. */
  takes: Schema.String,
  text: Schema.String,
  /** Which number the first word behind it has in the text, as the program counts whose file it is. */
  first: Schema.Literals([0, 1]),
});
export type ProjectCommand = typeof ProjectCommand.Type;

/** What stands between quotes is one word. */
const wordsIn = (text: string): ReadonlyArray<string> =>
  Array.from(text.matchAll(/"([^"]*)"|'([^']*)'|\S+/g), ([whole, double, single]) => double ?? single ?? whole);

const PLACE = /\\\$(?=\d|ARGUMENTS)|\$ARGUMENTS(?:\[(?<nth>\d+)\])?|\$(?<short>\d+)/g;

/** The message that a command stands for, with what was written behind it. What that says is never filled in itself. */
export function filledIn({ first, text }: Pick<ProjectCommand, "first" | "text">, written: string): string {
  const said = written.trim();
  const words = wordsIn(said);
  const places = Array.from(text.matchAll(PLACE)).filter(([place]) => !place.startsWith("\\"));
  const last = Math.max(
    ...places.flatMap(({ groups }) => (groups?.["short"] === undefined ? [] : [Number(groups["short"])])),
    -1,
  );
  const filled = text.replace(PLACE, (place, nth?: string, short?: string) => {
    if (place.startsWith("\\")) {
      return "$";
    }
    const number = nth ?? short;
    if (number === undefined) {
      return said;
    }
    const at = Number(number) - first;
    if (first === 0) {
      return words[at] ?? place;
    }
    // Of these the last one has all that is left, and one that nobody has written is nothing.
    return Number(number) === last ? words.slice(at).join(" ") : (words[at] ?? "");
  });
  return places.length > 0 || said === "" ? filled : `${filled}\n\n${first === 0 ? `ARGUMENTS: ${said}` : said}`;
}

/** Whether it asks for a command to be run, whose output would stand in its place. */
const asksToRun = (text: string): boolean => /(?:^|\s)!`[^`\n]+`|^```!/m.test(text);

const RUN_THEM = "Run the commands behind a `!` here yourself first: what they print belongs in their place.";

/** The message that an agent gets for it. It runs what the text wants to be run, with its own tools and under its own rules. */
export const messageOf = (command: Pick<ProjectCommand, "first" | "text">, written: string): string => {
  const text = filledIn(command, written);
  // What is asked for by the file, and not by what was written behind it.
  return asksToRun(command.text) ? `${text}\n\n${RUN_THEM}` : text;
};
