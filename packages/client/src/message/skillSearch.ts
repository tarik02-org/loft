import * as Latin from "@loft/utils/Latin";

import type { Mentionable } from "#/message/mentionable.ts";

/** `$HOME` and `$PATH`, which are written so everywhere. Names of skills have no capitals. */
const VARIABLE = /^[A-Z_][A-Z0-9_]+$/;
/** What stands for a skill has a letter, and nothing that names do not have: `$5`, `$(cmd)` and `${x}` are none. */
const WORDS = /^(?=.*\p{L})[\p{L}\d-]+$/u;

/** Whether a skill may be meant by what was typed after `$`. */
export const mayCall = (query: string): boolean => query === "" || (!VARIABLE.test(query) && WORDS.test(query));

const wordsIn = (text: string): ReadonlyArray<string> => text.toLowerCase().match(/[\p{L}\d]+/gu) ?? [];

/** How well a word that was typed fits: the lower the better; nothing if it does not. */
function fitOf(typed: string, name: string, about: ReadonlyArray<string>): number | undefined {
  const own = fitAsWritten(typed, name, about);
  const latin = Latin.of(typed);
  // Names of skills are in Latin letters, whatever a person types.
  return own ?? (latin === "" ? undefined : fitAsWritten(latin, name, about.map(Latin.of)));
}
function fitAsWritten(typed: string, name: string, about: ReadonlyArray<string>): number | undefined {
  const at = [
    name.startsWith(typed),
    wordsIn(name).some((word) => word.startsWith(typed)),
    name.includes(typed),
    about.some((word) => word.startsWith(typed)),
    // One or two letters are in the middle of almost any word.
    typed.length > 2 && about.some((word) => word.includes(typed)),
  ].indexOf(true);
  return at === -1 ? undefined : at;
}

/**
 * The skills that fit what was typed after `$`, by their names and by what is said of them, the best first and otherwise
 * in the order they have, so that one's own come before those of servers. A dollar is often no call, so what looks like something else finds none.
 */
export function skillsFor(skills: ReadonlyArray<Mentionable>, query: string): ReadonlyArray<Mentionable> {
  if (query === "") {
    return skills;
  }
  if (!mayCall(query)) {
    return [];
  }
  const typed = query.toLowerCase();
  const words = wordsIn(query);
  return skills
    .flatMap((skill) => {
      const { name = skill.id } = skill;
      // One of a server is found by that too.
      const about = wordsIn(name === skill.id ? skill.hint : `${skill.id} ${skill.hint}`);
      const fits = words.map((word) => fitOf(word, name, about));
      return fits.includes(undefined)
        ? []
        : [
            {
              skill,
              fit:
                name === typed
                  ? -2
                  : name.startsWith(typed)
                    ? -1
                    : fits.reduce<number>((sum, fit) => sum + (fit ?? 0), 0) / fits.length,
            },
          ];
    })
    .toSorted((one, other) => one.fit - other.fit)
    .map(({ skill }) => skill);
}
