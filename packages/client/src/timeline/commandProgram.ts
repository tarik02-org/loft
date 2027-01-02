import { readsLikeBash } from "@loft/domain/CommandShell";
import type { CallKind } from "@loft/domain/ThreadView";
import { showHidden } from "@loft/domain/hiddenText";
import { forEachChild, parse } from "unbash";
import type { AndOr, Command, CommandNode, PipelineNode, SyntaxNode } from "unbash";

// The program of a command of an agent, past what only leads up to that. Where no single one tells what a command does,
// there is none.

/** One of several commands after each other. */
interface Step {
  readonly node: CommandNode;
  /** What stands between the one before and it, and between it and the next one; empty where there is none. */
  readonly after: string;
  readonly before: string;
}

/** The commands of a text, one after another, as if nothing was within another one. */
function stepsIn(text: string): ReadonlyArray<Step> {
  const apart = (node: PipelineNode | AndOr, after: string, before: string): ReadonlyArray<Step> =>
    node.type === "AndOr" || node.type === "Pipeline"
      ? node.commands.flatMap((one, index) =>
          apart(one, node.operators[index - 1] ?? after, node.operators[index] ?? before),
        )
      : [{ node, after, before }];
  const { commands } = parse(text);
  return commands.flatMap(({ command, background }, index) =>
    apart(command, index === 0 ? "" : ";", background === true ? "&" : index === commands.length - 1 ? "" : ";"),
  );
}

/** What a command is made of, without quotes, from its program on. */
const wordsOf = ({ name, args }: Command): ReadonlyArray<string> =>
  name === undefined ? [] : [name.value, ...args.map((one) => (one.type === "Word" ? one.value : one.text))];
export const nameIn = (word = ""): string => word.split("/").at(-1) ?? "";

/** Whether another command says something of it, as in `$(…)`. */
function asksOther(node: SyntaxNode): boolean {
  let isAsking = node.type === "CommandExpansion";
  forEachChild(node, (child) => {
    isAsking ||= asksOther(child);
  });
  return isAsking;
}

const ASSIGNMENT = /^[A-Za-z_]\w*\+?=/;
function withoutAssignments(words: ReadonlyArray<string>): ReadonlyArray<string> {
  const first = words.findIndex((word) => !ASSIGNMENT.test(word));
  return first === -1 ? [] : words.slice(first);
}

/** What runs the program behind it, each with those of its options that take a word of their own. */
const WRAPPERS = new Map([
  ["command", /^$/],
  ["env", /^-[uCS]$/],
  ["exec", /^-a$/],
  ["nice", /^-n$/],
  ["nohup", /^$/],
  ["sudo", /^-[ughpCDRT]$/],
  ["time", /^$/],
  ["timeout", /^-[ks]$/],
]);
/** The words from the program on that a command is about. */
function unwrapped(words: ReadonlyArray<string>): ReadonlyArray<string> {
  const own = withoutAssignments(words);
  const name = nameIn(own[0]);
  const valued = WRAPPERS.get(name);
  if (valued === undefined || own.length < 2) {
    return own;
  }
  let at = 1;
  while (own[at]?.startsWith("-") === true) {
    at += valued.test(own[at] ?? "") ? 2 : 1;
  }
  return unwrapped(own.slice(name === "timeout" ? at + 1 : at));
}

/** A command from its program on, without what only runs that, as it is written and without quotes. */
export function aboutOf(node: Command) {
  const all = wordsOf(node);
  // `command -v` runs nothing.
  const words = all[0] === "command" && /^-[vV]$/.test(all[1] ?? "") ? all : unwrapped(all);
  const args = node.name === undefined ? [] : [node.name, ...node.args];
  return { words, args: args.slice(args.length - words.length) };
}

/** They say where or how the next one runs, or whether it does. */
export const LEADS_UP = new Set(
  ": . [ alias cd export popd pushd read set shopt source test trap true type ulimit umask unset wait".split(" "),
);
/** They do little, and what follows says more. */
const SMALL = new Set(["date", "echo", "mkdir", "printf", "pwd"]);
const SHELLS = new Set(["bash", "dash", "sh", "zsh"]);
/** A command that is given to a shell as a word may be another such one, but not for ever. */
const DEEPEST = 3;

/** The script that a shell is given as a word, and whether it gets anything more. */
export function scriptOf(
  words: ReadonlyArray<string>,
): { readonly script: string; readonly isAll: boolean } | undefined {
  const at = SHELLS.has(nameIn(words[0])) ? words.findIndex((word) => /^-\w*c$/.test(word)) : -1;
  const script = at === -1 ? undefined : words[at + 1];
  return script === undefined ? undefined : { script, isAll: at + 2 === words.length };
}

/** What a command is about, from its program on; `undefined` where no single one says it, or for a shell that is not read here. */
const mainWords = (command: string, shell?: string): ReadonlyArray<string> | undefined =>
  readsLikeBash(shell) ? mainIn(command, 0) : undefined;

/** The program of a command, where one says what it does. */
export const programOf = (command: string, shell?: string): string | undefined => {
  const words = mainWords(command, shell);
  return words && nameIn(words[0]);
};

const CHECKS = /^(?:tests?|checks?|lint|type-?check|fmt|format|clippy|vet)(?::.*)?$/;
/** Their first word is a file or a text, whatever it is called. */
const LISTS = new Set("cat cd cp echo find grep head jq less ls mkdir mv rg rm sed tail touch tree wc".split(" "));
const CHECKERS = new Set(
  "ava biome eslint jest mocha mypy oxlint phpunit playwright prettier pyright pytest rspec ruff shellcheck tox tsc tsgo vitest".split(
    " ",
  ),
);
/** They run another program, as in `npx vitest` and `pnpm exec vitest`. */
const RUNNERS = new Set(["bunx", "npx", "uvx"]);
const RUNS = new Set(["exec", "dlx", "x"]);

/** Whether it looks whether all is well: `pnpm test`, `cargo clippy`, `tsc -b`, `pnpm --filter web run test`. */
function isCheck(words: ReadonlyArray<string>): boolean {
  const [program, ...given] = words;
  const name = nameIn(program);
  if (CHECKERS.has(name) || given.includes("--test")) {
    return true;
  }
  const at = given.findIndex(
    (word, index) => !word.startsWith("-") && word !== "run" && given[index - 1]?.startsWith("--") !== true,
  );
  const first = given[at];
  if (first === undefined || LISTS.has(name)) {
    return false;
  }
  return (
    CHECKS.test(first) ||
    CHECKERS.has(nameIn(first)) ||
    (RUNNERS.has(name) && isCheck(given.slice(at))) ||
    (RUNS.has(first) && isCheck(given.slice(at + 1)))
  );
}

/** Whether it has to do with Git, or looks whether all is well. */
export function commandKind(command: string, shell?: string): Extract<CallKind, "command" | "git" | "test"> {
  const words = mainWords(command, shell) ?? [];
  return nameIn(words[0]) === "git" ? "git" : isCheck(words) ? "test" : "command";
}

function mainIn(command: string, depth: number): ReadonlyArray<string> | undefined {
  let small: ReadonlyArray<string> | undefined;
  for (const { node, after, before } of stepsIn(command)) {
    if (node.type === "TestCommand") {
      continue;
    }
    // Of a loop, a condition or a function no single program tells what it does.
    if (node.type !== "Command") {
      return small;
    }
    const own = unwrapped(wordsOf(node));
    const name = nameIn(own[0]);
    const isLast = before === "";
    // What it asks for a value may be all that it does.
    if ((own.length === 0 || name === "export") && asksOther(node)) {
      return small;
    }
    if (own.length === 0 || LEADS_UP.has(name) || (name === "exit" && after === "||")) {
      continue;
    }
    if (/^[$`]/.test(name) || (name === "sleep" && !isLast)) {
      return small;
    }
    const given = scriptOf(own);
    if (given !== undefined && depth < DEEPEST) {
      return mainIn(given.script, depth + 1);
    }
    if (!SMALL.has(name) || before.startsWith("|") || (node.redirects.length > 0 && name !== "mkdir")) {
      return small !== undefined && SMALL.has(name) ? small : own;
    }
    small ??= own;
  }
  return small;
}

/** A command as a row shows it: only what a shell is told, if it is one that is told something and gets nothing more. */
export function shownCommand(command: string, shell?: string): string {
  const text = command.trim();
  if (!readsLikeBash(shell)) {
    return showHidden(text);
  }
  const [only, ...others] = parse(text).commands;
  const node = only?.background === true || others.length > 0 ? undefined : only?.command;
  const isAlone = node?.type === "Command" && node.prefix.length === 0 && node.redirects.length === 0;
  const given = isAlone ? scriptOf(wordsOf(node)) : undefined;
  return showHidden(given?.isAll === true ? given.script.trim() || text : text);
}
