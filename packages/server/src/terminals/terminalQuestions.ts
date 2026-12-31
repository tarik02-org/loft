import type { Question } from "@loft/engine/Tool";

/** Git says so of a login that it could not ask for, and what follows is why. */
const NOT_A_QUESTION = "(?<!could not read )";
const GIT = new RegExp(
  String.raw`${NOT_A_QUESTION}(?:Username for '(?<user>[^']*)': .*|Password for '(?<password>[^']*)': )$`,
  "u",
);
/** What `ssh` and `sudo` ask. A `sudo` in another language still begins with its name. */
const OTHERS = [
  /continue connecting \(yes\/no(?:\/\[fingerprint\])?\)\? \S*$/u,
  /^Please type 'yes'(?:,| or) 'no'(?: or the fingerprint)?: \S*$/u,
  /^Enter passphrase for (?:key )?\S.*: $/u,
  /^\S+@\S+'s password: $/u,
  /^\[sudo(?::[^\]]*)?\] .*[:：] ?$/u,
];

/** Who is to sign in stands before the host. */
const USER = /^([a-z][a-z\d+.-]*:\/\/)[^/@]*@/iu;

/**
 * The question that a line without an end stands at, where a program that is known for it asks at its terminal. What only
 * looks like a question may be a build that says what it does.
 */
export const questionIn = (line: string): Question | undefined => {
  const git = GIT.exec(line)?.groups;
  if (git !== undefined) {
    return { loginAt: (git["user"] ?? git["password"] ?? "").replace(USER, "$1") };
  }
  return OTHERS.some((question) => question.test(line)) ? {} : undefined;
};

const HIDDEN = "[not shown]";
const TYPED = new RegExp(
  String.raw`${NOT_A_QUESTION}(Username for '[^'\n]*': )(?!fatal: )[^\n]+?(?=fatal: could not read |$)`,
  "gmu",
);
const USER_ASKED = /(Password for '[a-z][a-z\d+.-]*:\/\/)[^'/@\n]*@/giu;

/** A text of a terminal for an agent: who signed in with Git is theirs to know, and some type a token there. */
export const withoutLogins = (text: string): string =>
  text.replace(TYPED, `$1${HIDDEN}`).replace(USER_ASKED, `$1${HIDDEN}@`);

/** The same for a screen, on which a long line goes on in the next row. */
export const screenWithoutLogins = (screen: string, cols: number): string => {
  const lines: Array<Array<string>> = [];
  let goesOn = false;
  for (const row of screen.split("\n")) {
    if (goesOn) {
      lines.at(-1)?.push(row);
    } else {
      lines.push([row]);
    }
    // A space at its end is not drawn.
    goesOn = row.length >= cols - 1;
  }
  return lines
    .map((rows) => {
      const line = rows.join("");
      const shown = withoutLogins(line);
      return shown === line ? rows.join("\n") : shown;
    })
    .join("\n");
};
