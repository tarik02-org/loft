import * as Schema from "effect/Schema";

/** A shell of an environment, such as Bash or PowerShell. The one of the desktop app is in `Shell.ts`. */
export const CommandShell = Schema.Struct({
  /** That of its program, by which people and agents choose it: `zsh`, `pwsh`. */
  name: Schema.String,
  path: Schema.String,
});
export type CommandShell = typeof CommandShell.Type;

/** What one is chosen by: its name, or the full path of one that Loft does not find. */
export const ShellChoice = Schema.String.check(
  Schema.isPattern(/^[^\0\r\n"]+$/, { description: "the name of a shell, or its full path" }),
);

export const BASH = "bash";

/** What a shell is called that is at this path. */
export const shellAt = (path: string): string =>
  (path.split(/[\\/]/).at(-1) ?? path).replace(/\.exe$/i, "").toLowerCase();

const TITLES: ReadonlyMap<string, string> = new Map([
  [BASH, "Bash"],
  ["zsh", "Zsh"],
  ["pwsh", "PowerShell"],
  ["powershell", "Windows PowerShell"],
  ["cmd", "Command Prompt"],
]);
/** As people know it. */
export const shellTitle = (choice: string): string => TITLES.get(shellAt(choice)) ?? shellAt(choice);

const LIKE_BASH = new Set([BASH, "dash", "ksh", "sh", "zsh"]);
/** Whether what reads Bash also understands a command for this one. Without a name it is for Bash. */
export const readsLikeBash = (choice: string | undefined): boolean =>
  choice === undefined || LIKE_BASH.has(shellAt(choice));

/** A command as somebody decides about it, who has to know what runs it. */
export const commandIn = (command: string, choice: string | undefined): string =>
  choice === undefined ? command : `${choice}: ${command}`;

export class NoShell extends Schema.TaggedError<NoShell>()("NoShell", {
  environment: Schema.String,
  shell: Schema.String,
  /** The names of those that are there. */
  others: Schema.Array(Schema.String),
}) {
  override get message(): string {
    const others = this.others.length === 0 ? "" : ` It has: ${this.others.join(", ")}.`;
    return `${this.environment} has no shell "${this.shell}".${others}`;
  }
}
