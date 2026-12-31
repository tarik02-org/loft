import * as Schema from "effect/Schema";

/** What a tool does with what is there: a list only reads, and what cannot be taken back is dangerous. */
export const Category = Schema.Literals(["read", "write", "dangerous"]);
export type Category = typeof Category.Type;

/** What a server says of a tool, `null` where it says nothing. */
interface ToolHints {
  readonly name: string;
  readonly isReadOnly: boolean;
  readonly isDestructive: boolean | null;
}

const TAKES_AWAY: ReadonlySet<string> = new Set(["delete", "remove", "drop", "destroy", "purge", "wipe"]);
/** The words of `delete_issue`, `issues.delete` and `deleteIssue`. */
const wordsOf = (name: string): ReadonlyArray<string> => name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [];

/** Whether it is dangerous by nothing but its name, as its server does not say whether it takes something away. */
export const isDangerousByName = ({ name, isReadOnly, isDestructive }: ToolHints): boolean =>
  !isReadOnly && isDestructive === null && wordsOf(name).some((word) => TAKES_AWAY.has(word.toLowerCase()));

/**
 * What a tool of a server is, by its own word. The specification takes a tool that says nothing for a destructive one.
 * Most say nothing, and then all of them would ask.
 */
export const categoryOf = (hints: ToolHints): Category =>
  hints.isReadOnly ? "read" : hints.isDestructive === true || isDangerousByName(hints) ? "dangerous" : "write";
