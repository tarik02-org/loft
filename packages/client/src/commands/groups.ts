import type { Command } from "@loft/plugin/client/Command";
import * as SearchWords from "@loft/utils/SearchWords";

interface CommandGroup {
  readonly title: string;
  readonly commands: ReadonlyArray<Command>;
}

/** Under their headings, in the order of the list. */
export const groupsOf = (commands: ReadonlyArray<Command>): ReadonlyArray<CommandGroup> =>
  [...Map.groupBy(commands, ({ group }) => group)].map(([title, own]) => ({ title, commands: own }));

/**
 * Those that have all words of a query in their titles, headings or what else they are found by. In each group, those
 * that are called so come first.
 */
export function findCommands<Found extends Command>(commands: ReadonlyArray<Found>, query: string) {
  const words = SearchWords.of(query);
  const isIn = (text: string) => SearchWords.areIn(text, words);
  const found = commands.filter(({ title, group, words: others = "" }) => isIn(`${group} ${title} ${others}`));
  const isCalledSo = ({ title, group }: Command) => isIn(`${group} ${title}`);
  return [...Map.groupBy(found, ({ group }) => group).values()].flatMap((own) =>
    own.toSorted((one, other) => Number(isCalledSo(other)) - Number(isCalledSo(one))),
  );
}

/** The few that are worth a place among other things: only what is called so itself, or found by other words, and not by its heading. */
export function fewCommands<Found extends Command>(
  commands: ReadonlyArray<Found>,
  query: string,
  most: number,
): ReadonlyArray<Found> {
  const words = SearchWords.of(query);
  const found = commands.filter(({ title, words: others = "" }) => SearchWords.areIn(`${title} ${others}`, words));
  return words.length === 0 ? [] : SearchWords.byRank(found, query, ({ title }) => title).slice(0, most);
}
