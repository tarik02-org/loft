import type { Command, Slash } from "@loft/plugin/client/Command";
import * as SearchWords from "@loft/utils/SearchWords";

import { IN_MESSAGES } from "#/commands/catalog.ts";

// Commands that are called at the beginning of a message, behind `/`. Such a message is done here, and never sent.

export interface SlashCommand extends Command {
  readonly slash: Slash;
}
const isSlash = (command: Command): command is SlashCommand => command.slash !== undefined;

const placeOf = ({ id }: Command): number => (IN_MESSAGES.includes(id) ? IN_MESSAGES.indexOf(id) : IN_MESSAGES.length);

/** In the order in which they are listed. Where two have the same word, the app's own is meant, as it is before the other. */
export const slashCommands = (commands: ReadonlyArray<Command>): ReadonlyArray<SlashCommand> =>
  commands
    .filter(isSlash)
    .toSorted((one, other) => placeOf(one) - placeOf(other))
    .filter(({ slash: { word } }, at, all) => all.findIndex((one) => one.slash.word === word) === at);

export interface SlashCall {
  readonly command: SlashCommand;
  /** What stands behind the word. */
  readonly text: string;
}

const CALL = /^\/(?<word>\S+)(?:\s+(?<text>[\s\S]*))?$/;

/** The command that a message is; nothing if it is one for the agent, as a path is, or a word that takes no text and has some. */
export function slashCall(message: string, commands: ReadonlyArray<Command>): SlashCall | undefined {
  const { word, text = "" } = CALL.exec(message.trimEnd())?.groups ?? {};
  const command = slashCommands(commands).find(
    ({ slash }) => word !== undefined && [slash.word, slash.also].includes(word),
  );
  return command === undefined || (text !== "" && command.slash.takes === undefined) ? undefined : { command, text };
}

/** Those whose word has what was typed behind the `/`, first those that begin with it. */
export const slashFor = (commands: ReadonlyArray<Command>, query: string): ReadonlyArray<SlashCommand> =>
  byBeginning(slashCommands(commands), query, ({ slash: { word, also } }) =>
    also === undefined ? word : `${word} ${also}`,
  );

/** Those that have a query in their names, the best first. */
export function byBeginning<One>(
  all: ReadonlyArray<One>,
  query: string,
  nameOf: (one: One) => string,
): ReadonlyArray<One> {
  const words = SearchWords.of(query);
  const found = all.filter((one) => SearchWords.areIn(nameOf(one), words));
  return SearchWords.byRank(found, query, nameOf);
}

/** The one that a person means by its name: the one that is called so, or the only one that has all of the words. */
export function meant<One>(
  all: ReadonlyArray<One>,
  name: string,
  namesOf: (one: One) => ReadonlyArray<string>,
): One | undefined {
  const words = SearchWords.of(name);
  if (words.length === 0) {
    return undefined;
  }
  const wanted = SearchWords.phrase(name);
  const [called, ...others] = all.filter((one) => namesOf(one).some((own) => SearchWords.phrase(own) === wanted));
  const [found, ...more] = all.filter((one) => SearchWords.areIn(namesOf(one).join(" "), words));
  return called !== undefined && others.length === 0 ? called : more.length === 0 ? found : undefined;
}
