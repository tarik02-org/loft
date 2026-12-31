import { isThisComputer, overTls } from "@loft/domain/ownTls";

import CONNECT_WINDOWS from "./connect.ps1" with { type: "text" };
import CONNECT from "./connect.sh" with { type: "text" };
import { PROGRAMS } from "./ProgramFiles.ts";
import type { ProgramName } from "./ProgramFiles.ts";

/** What a word of `ComputerLinks.invite` looks like. Nothing else gets into a script. */
const INVITATION = /^[\da-f]{32}$/;
/** In the place of such a word, for who only signs in. */
const SIGNS_IN = "login";
export const isWord = (program: ProgramName, word: string) =>
  INVITATION.test(word) || (program === "loft" && word === SIGNS_IN);

/** Whether nobody on the way can read along, or say anything of their own. */
const isSafeOrigin = (origin: string): boolean => {
  const { protocol, hostname } = new URL(origin);
  return protocol === "https:" || isThisComputer(hostname);
};

/** Loft Link refuses such a way by itself. Whoever runs the command was told of it beside that. */
const anywayFor = (program: ProgramName, { origin, pin }: Pick<ScriptOptions, "origin" | "pin">): string =>
  program === "loft" && pin === undefined && !isSafeOrigin(origin) ? "--without-https" : "";

/** As a word of a shell, whatever is in it. */
export const quoted = (text: string) => `'${text.replaceAll("'", String.raw`'\''`)}'`;

/** What stands in the script for whoever reads it before they run it. */
const ABOUT: Readonly<Record<ProgramName | typeof SIGNS_IN, string>> = {
  login: 'It signs you in to that Loft.\n# To sign out, run "loft logout".',
  loft: 'It then starts automatically. Agents only see the folders you choose afterwards.\n# To remove it, run "loft link remove".',
  "loft-microsandbox":
    "It then starts automatically and runs sandboxes for that Loft, which has no other access\n# to this server. At the end it prints how to remove everything again.",
};

/** The same for Windows, where that is another. */
const ABOUT_WINDOWS: Readonly<Record<ProgramName | typeof SIGNS_IN, string>> = {
  ...ABOUT,
  loft: `${ABOUT.loft}\n# To let agents work here, Windows asks an administrator once to approve a separate user for them.`,
  "loft-microsandbox":
    "It then starts whenever you sign in, and runs sandboxes for that Loft, which has no other\n# access to this computer. At the end it prints how to remove everything again.",
};

/** By which words each calls the Loft that is named behind them. */
const CONNECTS: Readonly<Record<ProgramName, string>> = {
  loft: "link connect",
  "loft-microsandbox": "connect",
};

type Values = Readonly<Record<string, string>>;

const START = "#!/bin/sh\n";
/** The script for Linux and macOS with these values before it. */
const forShell = (program: ProgramName, values: Values, about = ABOUT[program]): string => {
  const all = {
    TITLE: PROGRAMS[program].title,
    PROGRAM: program,
    CONNECTS: CONNECTS[program],
    LOFT: "",
    AT: "",
    PIN: "",
    WORD: "",
    FILES: "",
    ANYWAY: "",
    REFUSED: "",
    ...values,
  };
  return CONNECT.replace("ABOUT", () => about).replace(START, () =>
    [START, ...Object.entries(all).map(([name, value]) => `${name}=${quoted(value)}\n`), "\n"].join(""),
  );
};
/** The same for PowerShell, in which a quote within a text is written twice. */
const forPowerShell = (program: ProgramName, values: Values, about = ABOUT_WINDOWS[program]): string => {
  const all = {
    Title: PROGRAMS[program].title,
    Name: program,
    Connects: CONNECTS[program],
    Loft: "",
    At: "",
    Pin: "",
    Word: "",
    File: "",
    Hash: "",
    Anyway: "",
    Refused: "",
    ...values,
  };
  const before = Object.entries(all).map(([name, value]) => `$${name} = '${value.replaceAll("'", "''")}'\n`);
  return [...before, "\n", CONNECT_WINDOWS.replace("ABOUT", () => about)].join("");
};

/** What reads a script. */
export type ScriptFor = "shell" | "powershell";

const refusing = (program: ProgramName, reader: ScriptFor, why: string): string =>
  reader === "powershell" ? forPowerShell(program, { Refused: why }) : forShell(program, { REFUSED: why });
export const none = (program: ProgramName, reader: ScriptFor): string => {
  const { title } = PROGRAMS[program];
  return refusing(program, reader, `This Loft was built without ${title}, so you can't download it here.`);
};

interface ScriptOptions {
  readonly origin: string;
  /** Of Loft's own TLS, if that gets here: `@loft/domain/ownTls`. */
  readonly pin: string | undefined;
  /** By which Loft knows a machine that is added, or that somebody signs in on. */
  readonly word: string;
  readonly hashes: ReadonlyMap<string, string>;
}

/** Gets a program, and connects the machine with it or signs in. */
export const programScript = (
  program: ProgramName,
  reader: ScriptFor,
  { origin, pin, word, hashes }: ScriptOptions,
): string => {
  const files = Object.entries<string>(PROGRAMS[program].files);
  const at = pin === undefined ? origin : overTls(origin);
  const anyway = anywayFor(program, { origin, pin });
  const isLogin = word === SIGNS_IN;
  const texts = reader === "shell" ? ABOUT : ABOUT_WINDOWS;
  const about = isLogin ? texts.login : texts[program];
  const [connects, invitation] = isLogin ? [SIGNS_IN, ""] : [CONNECTS[program], word];
  if (reader === "shell") {
    const values = {
      CONNECTS: connects,
      LOFT: origin,
      AT: at,
      PIN: pin ?? "",
      WORD: invitation,
      ANYWAY: anyway,
      FILES: files.map(([system, file]) => `${system} ${file} ${hashes.get(file) ?? ""}`).join("\n"),
    };
    return forShell(program, values, about);
  }
  const file = files.find(([system]) => system === "Windows x86_64")?.[1];
  if (file === undefined) {
    return refusing(program, reader, `${PROGRAMS[program].title} isn't available for Windows.`);
  }
  const values = {
    Connects: connects,
    Loft: origin,
    At: at,
    Pin: pin ?? "",
    Word: invitation,
    File: file,
    Hash: hashes.get(file) ?? "",
    Anyway: anyway,
  };
  return forPowerShell(program, values, about);
};
