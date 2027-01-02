import { readsLikeBash } from "@loft/domain/CommandShell";
import { showHidden } from "@loft/domain/hiddenText";
import * as Excerpt from "@loft/utils/Excerpt";
import * as PosixPath from "@loft/utils/PosixPath";
import { forEachChild, parse } from "unbash";
import type { Command, CommandArgument, HereDoc, Redirection, SyntaxNode, Word } from "unbash";

import { aboutOf, LEADS_UP, nameIn, scriptOf } from "#/timeline/commandProgram.ts";

// What the row of a command without a description says: what the command is about, in a line. What only leads up to that
// or trims its output is left out, and what changes something never is.

interface FileRead {
  readonly path: string;
  readonly lines?: string | undefined;
}

type Step =
  | { readonly _tag: "Reads"; readonly files: ReadonlyArray<FileRead> }
  | { readonly _tag: "Writes"; readonly files: ReadonlyArray<FileRead> }
  | {
      readonly _tag: "Runs";
      readonly words: string;
      /** `says` is shown where there is nothing else, `prepares` where nothing else is done, and `looks` after what is. */
      readonly weight: "says" | "prepares" | "looks" | "does";
    };

const MOST_STEPS = 4;
const MOST_FILES = 3;
/** Of a step that has others behind it, which would be out of sight. */
const LONGEST_STEP = 80;
const LONGEST_QUOTED = 60;

const split = (names: string) => new Set(names.split(" "));
const SKIPPED = split("break continue declare exit local return shift typeset");
const SAYS = split("date echo printf pwd sleep");
const PREPARES = split("mkdir touch");
const LOOKS = split(
  "basename cat cmp command cut df diff dirname du egrep fgrep file find grep head jq less ls md5sum more nl ps readlink realpath rg sha256sum stat tac tail tr tree type uname uniq wc which whoami",
);
const READERS = split("cat head less more nl tac tail");
const SEARCHERS = split("egrep fgrep grep rg");
const TRIMMERS = split("cat column cut fold head less more nl sort tail tr uniq");
const FIND_DOES = /^-(?:delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)$/;
const INTERPRETER = /^(?:bun|deno|node|perl|php|python[\d.]*|ruby)$/;
const INLINE = /^(?:-\w*[ce]|-p|--eval|--print)$/;
/** What cannot be taken back, or goes over the network. */
const GRAVE =
  /(?:^|\| |xargs (?:-\S+ )*)(?:curl|dd|docker|gh|glab|helm|kill|killall|kubectl|mv|pkill|rm|rmdir|rsync|scp|sed (?:-\S+ )*-\w*i\S*|sh|bash|ssh|truncate|wget|git (?:\S+ )*?(?:branch -D|checkout|clean|clone|fetch|pull|push|rebase|reset|restore|stash)|\S+ (?:\S+ )*?(?:deploy|publish))(?: |$)|^find .*-(?:delete|exec)/;

const CHANGES =
  /(?:^|\| )(?:chmod|chown|cp|install|ln|patch|tee|git (?:-\S+ )*(?:add|am|apply|cherry-pick|commit|merge|revert|tag)) |> /;

interface Written {
  readonly path: string;
  /** As in `>>` or `2>`. */
  readonly sign: string;
}

interface Simple {
  readonly node: Command;
  /** From its program on. */
  readonly args: ReadonlyArray<CommandArgument>;
  readonly words: ReadonlyArray<string>;
  readonly name: string;
  /** The files that its output goes to. */
  readonly into: ReadonlyArray<Written>;
  readonly heredoc: HereDoc | undefined;
}

/** The files that output goes to. */
const writtenBy = (redirects: ReadonlyArray<Redirection>): ReadonlyArray<Written> =>
  redirects.flatMap((one) =>
    one.type === "Redirect" &&
    one.operator.includes(">") &&
    one.target !== undefined &&
    !/^(?:\/dev\/(?:null|stdout|stderr|tty)|-|\d+)$/.test(one.target.value)
      ? [
          {
            path: one.target.value,
            sign: `${one.descriptor?.type === "FileDescriptor" ? one.descriptor.value : ""}${one.operator}`,
          },
        ]
      : [],
  );

function simpleOf(node: Command): Simple {
  const { args, words } = aboutOf(node);
  const heredoc = node.redirects.find((one) => one.type === "HereDoc");
  return { node, args, words, name: nameIn(words[0]), into: writtenBy(node.redirects), heredoc };
}

const NONE = /(?!)/;
const isOption = (word: string) => word.startsWith("-") && word !== "-";

/** The arguments that are no options, nor what belongs to one. */
function operands(words: ReadonlyArray<string>, valued: RegExp): ReadonlyArray<string> {
  const end = words.indexOf("--");
  const before = end === -1 ? words : words.slice(0, end);
  return [
    ...before.filter((word, index) => !isOption(word) && !valued.test(before[index - 1] ?? "")),
    ...(end === -1 ? [] : words.slice(end + 1)),
  ];
}

const RANGE = /^(?<from>\d+)(?:,(?<to>\d+))?p$/;

/** The lines that `sed -n` prints, such as `1–420`. */
function linesIn(script: string): string | undefined {
  const ranges = script
    .split(/[;\n]/)
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => RANGE.exec(part)?.groups);
  return ranges.length > 0 && ranges.every((range) => range !== undefined)
    ? ranges.map(({ from, to }) => (to === undefined ? from : `${from}–${to}`)).join(",")
    : undefined;
}

/** What is printed by `sed -n` that changes and writes nothing. */
function printedBy({ name, words }: Simple) {
  const given = words.slice(1);
  if (name !== "sed" || !given.some((word) => /^-[nEr]*n[nEr]*$/.test(word))) {
    return undefined;
  }
  const [script = "", ...files] = given.filter((word) => !/^-[nEr]+$/.test(word));
  const commands = script.replaceAll(/\/(?:[^/\\]|\\.)*\//g, "");
  return files.some(isOption) || !/^[\d\s,;$+~!{}=pqdI]*$/.test(commands)
    ? undefined
    : { files, lines: linesIn(script) };
}

/** The files that a command does nothing with but print them. */
function filesRead(one: Simple): ReadonlyArray<FileRead> | undefined {
  const printed = printedBy(one);
  const { name, words } = one;
  const files =
    printed?.files.map((path) => ({ path, lines: printed.lines })) ??
    (READERS.has(name)
      ? operands(words.slice(1), name === "head" || name === "tail" ? /^-[nc]$/ : NONE).map((path) => ({ path }))
      : []);
  const named = files.filter(({ path }) => path !== "-");
  return one.into.length > 0 || named.length === 0 || named.some(({ path }) => /^\$[\w{}@*]+$|[$<>]\(|`/.test(path))
    ? undefined
    : named;
}

interface Search {
  readonly program: string;
  readonly pattern: string;
  readonly where: ReadonlyArray<string>;
}

function searchIn({ name, words }: Simple): Search | undefined {
  const isGit = name === "git" && words[1] === "grep";
  if (!isGit && !SEARCHERS.has(name)) {
    return undefined;
  }
  const given = words.slice(isGit ? 2 : 1);
  if (
    given.some((word) =>
      /^(?:-[a-zA-Z]*[vL][a-zA-Z]*|--invert-match|--files\S*|--type-list|--replace\S*|--pre\S*)$/.test(word),
    )
  ) {
    return undefined;
  }
  const valued =
    name === "rg"
      ? /^(?:-[a-zA-Z]*[ABCefgjmrtTM]|--(?:glob|iglob|type|type-not|max-count|context|max-depth|max-columns|sort))$/
      : /^(?:-[a-zA-Z]*[ABCefm]|--(?:include|exclude|exclude-dir|max-count|context))$/;
  const named = given.flatMap((word, index) => (/^-[a-zA-Z]*e$/.test(given[index - 1] ?? "") ? [word] : []));
  const rest = operands(given, valued);
  const pattern = named.length > 0 ? named.join("|") : rest[0];
  const paths = named.length > 0 ? rest : rest.slice(1);
  const globs = given.flatMap((word, index) =>
    /^(?:-g|--glob|--include)$/.test(given[index - 1] ?? "")
      ? [word]
      : (/^(?:--glob|--include)=(?<glob>.+)$/.exec(word)?.groups?.["glob"] ?? []),
  );
  return pattern === undefined || pattern === ""
    ? undefined
    : {
        program: isGit ? "git grep" : name,
        pattern,
        where: paths.length > 0 ? paths : globs.filter((glob) => !glob.startsWith("!")),
      };
}

const quoted = (text: string) => (/\s/.test(text) ? `“${text}”` : text);
const searchWords = ({ program, pattern, where }: Search): string =>
  `${program} ${quoted(Excerpt.start(Excerpt.line(pattern), LONGEST_QUOTED))}${
    where.length === 0 ? "" : ` in ${where.length === 1 ? where[0] : listed(where.map((path) => ({ path })))}`
  }`;

/** The names of files, with the folder of those that are called the same. */
function listed(files: ReadonlyArray<FileRead>): string {
  const lines = new Map<string, Array<string>>();
  for (const file of files) {
    const own = lines.get(file.path) ?? [];
    lines.set(file.path, file.lines === undefined || own.includes(file.lines) ? own : [...own, file.lines]);
  }
  const paths = [...lines.keys()];
  const named = Map.groupBy(paths, (path) => PosixPath.name(path));
  const names = paths.map((path) => {
    const name = PosixPath.name(path);
    const isTelling = named.get(name)?.length === 1 && !name.includes("*");
    const shown = (isTelling ? name : path.split("/").slice(-2).join("/")) || path;
    const own = lines.get(path) ?? [];
    return paths.length > 2 || own.length === 0 ? shown : `${shown}:${own.join(",")}`;
  });
  const more = names.length - MOST_FILES;
  return `${names.slice(0, MOST_FILES).join(", ")}${more > 0 ? ` +${more}` : ""}`;
}

/** The first line of a text, with a sign that there was more. */
function firstLine(text: string, longest: number): string {
  const whole = text.trim();
  const line = Excerpt.line(whole.split(/\r?\n/, 1)[0] ?? "");
  const shown = Excerpt.start(line, longest);
  return shown === line && /[\r\n]/.test(whole) ? `${line} …` : shown;
}

/** The body of a heredoc within a word, as in `-m "$(cat <<'EOF' … )"`. */
function bodyIn(node: SyntaxNode): string | undefined {
  let found = node.type === "HereDoc" ? node.body.text : undefined;
  forEachChild(node, (child) => {
    found ??= bodyIn(child);
  });
  return found;
}

function wordShown(one: CommandArgument): string {
  const { text } = one;
  const isLong = text.length > LONGEST_QUOTED && /\s/.test(text);
  return isLong || /[\r\n]/.test(text)
    ? `"${firstLine((one.type === "Word" && bodyIn(one)) || (one.type === "Word" ? one.value : text), LONGEST_QUOTED)}"`
    : Excerpt.start(text, 2 * LONGEST_QUOTED);
}

const PURPOSE = /^\s*(?:#(?!!)|\/\/|\/\*+|"""|''')\s*(?<purpose>[^\n]*\p{L}{2}[^\n]*)/u;
const purposeOf = (program: string): string | undefined =>
  PURPOSE.exec(program)?.groups?.["purpose"]?.replaceAll(/^[-=#*\s]+|(?:[-=#\s]|\*\/|"""|''')+$/g, "");

/** A program that is written into the command: by its first comment, or the files that it names. */
function inlineProgram({ name, args, words, heredoc }: Simple): string | undefined {
  const at = words.findIndex((word, index) => index > 0 && INLINE.test(word)) + 1;
  const program = at === 0 ? heredoc?.body.text : words[at];
  if (!INTERPRETER.test(name) || program === undefined) {
    return undefined;
  }
  if (at > 0 && program.length <= LONGEST_QUOTED && !program.includes("\n")) {
    return args.map(wordShown).join(" ");
  }
  const files = [...program.matchAll(/["'`](?<path>[\w.@~-]*(?:\/[\w.@-]+)+\.\w{1,5})["'`]/g)].flatMap(({ groups }) =>
    groups?.["path"] === undefined ? [] : [{ path: groups["path"] }],
  );
  const shown = at === 0 ? `${name} …` : `${name} ${words[at - 1] ?? ""} …`;
  return purposeOf(program) ?? (files.length === 0 ? shown : `${shown} ${listed(files)}`);
}

function commandShown(one: Simple): string {
  const search = one.into.length === 0 ? searchIn(one) : undefined;
  const from = one.node.redirects.flatMap((redirect) =>
    redirect.type === "Redirect" && redirect.operator === "<" && redirect.target !== undefined
      ? [`< ${redirect.target.text}`]
      : [],
  );
  const own = search === undefined ? (inlineProgram(one) ?? one.args.map(wordShown).join(" ")) : searchWords(search);
  return [own, ...from, ...one.into.map(({ sign, path }) => `${sign} ${path}`)].join(" ");
}

function weightOf({ name, words, into }: Simple): Extract<Step, { readonly _tag: "Runs" }>["weight"] {
  if (into.length > 0 || (name === "find" && words.some((word) => FIND_DOES.test(word)))) {
    return "does";
  }
  return SAYS.has(name) ? "says" : PREPARES.has(name) ? "prepares" : LOOKS.has(name) ? "looks" : "does";
}

/** Whether it has a file to write to among its arguments. */
const hasOutput = ({ name, words }: Simple): boolean =>
  name === "sort"
    ? words.some((word) => /^(?:-[a-zA-Z]*o|--output)/.test(word))
    : name === "uniq" && operands(words.slice(1), /^-[fsw]$/).length > 1;

/** Whether it only makes the output of the one before it shorter. */
const isTrimming = (one: Simple, isOfLook: boolean): boolean =>
  one.into.length === 0 &&
  !hasOutput(one) &&
  ((TRIMMERS.has(one.name) && filesRead(one) === undefined) ||
    printedBy(one)?.files.length === 0 ||
    (SEARCHERS.has(one.name) && (!isOfLook || searchIn(one) === undefined)));
const isFeeding = (one: Simple): boolean =>
  one.into.length === 0 &&
  (one.name === "echo" || one.name === "printf" || (one.name === "cat" && one.heredoc !== undefined));

/** Commands that pass their output on, or a single one. */
function pipelineStep(all: ReadonlyArray<Simple>): Step | undefined {
  const isFed = all[0] !== undefined && isFeeding(all[0]) && all.slice(1).some((one) => !isTrimming(one, false));
  const fed = isFed ? all.slice(1) : all;
  const [first, ...others] = fed;
  if (first === undefined) {
    return undefined;
  }
  const isOfLook = weightOf(first) === "looks" || first.name === "git";
  const rest = others.filter((one) => !isTrimming(one, isOfLook));
  const read = filesRead(first);
  const [then] = rest;

  if (read !== undefined && then === undefined) {
    const lines = others.map((one) => printedBy(one)?.lines).find((found) => found !== undefined);
    const [only] = read;
    return {
      _tag: "Reads",
      files: read.length === 1 && only !== undefined ? [{ ...only, lines: only.lines ?? lines }] : read,
    };
  }
  if (read !== undefined && then !== undefined && rest.length === 1 && then.into.length === 0) {
    const search = searchIn(then);
    if (search !== undefined) {
      return {
        _tag: "Runs",
        words: searchWords({ ...search, where: read.map(({ path }) => path) }),
        weight: "looks",
      };
    }
  }
  const isTee = first.name === "tee" && isFed;
  if (then === undefined && ((first.name === "cat" && first.words.length === 1 && first.into.length > 0) || isTee)) {
    const files = isTee ? operands(first.words.slice(1), NONE).map((path) => ({ path })) : first.into;
    return { _tag: "Writes", files };
  }
  const shown = [first, ...rest];
  const weights = shown.map(weightOf);
  return {
    _tag: "Runs",
    words: shown.map(commandShown).join(" | "),
    weight: weights.every((weight) => weight === weights[0])
      ? (weights[0] ?? "does")
      : weights.includes("does")
        ? "does"
        : "looks",
  };
}

const isSkipped = ({ name, words, into }: Simple): boolean =>
  into.length === 0 && (words.length === 0 || LEADS_UP.has(name) || SKIPPED.has(name));

/** The script that a shell runs and nothing else, given as a word or a heredoc. */
function scriptAlone({ name, words, into, heredoc }: Simple): string | undefined {
  if (into.length > 0) {
    return undefined;
  }
  return (
    scriptOf(words)?.script ??
    (/^(?:ba|da|z)?sh$/.test(name) && words.slice(1).every(isOption) ? heredoc?.body.text : undefined)
  );
}

/** What the variables are that a command sets itself, where it says so. */
type Variables = Map<string, ReadonlyArray<string>>;

const isPlain = (word: Word) => !/[$`]/.test(word.text);

/** A path once for each value of a variable in it. */
function expanded(path: string, variables: Variables): ReadonlyArray<string> {
  const found = /\$(?:\{(?<braced>\w+)\}|(?<bare>\w+))/.exec(path);
  const name = found?.groups?.["braced"] ?? found?.groups?.["bare"];
  const values = name === undefined ? undefined : variables.get(name);
  return found === null || values === undefined
    ? [path]
    : values.map((value) => path.slice(0, found.index) + value + path.slice(found.index + found[0].length));
}

/** A command may be given to a shell as a word of another such one, but not for ever. */
const DEEPEST = 3;

/** All that a script does, one after another, as if nothing was within another one. */
function stepsIn(root: SyntaxNode, depth = 0, variables: Variables = new Map()): ReadonlyArray<Step> {
  const within = (node: SyntaxNode): ReadonlyArray<Step> => {
    const found: Array<Step> = [];
    forEachChild(node, (child) => {
      found.push(...visit(child));
    });
    return found;
  };

  const withValues = (one: Simple): Simple => ({
    ...one,
    words: one.words.flatMap((word, index) => (index === 0 ? [word] : expanded(word, variables))),
  });

  const ofCommands = (commands: ReadonlyArray<Command>): ReadonlyArray<Step> => {
    const all = commands.map((command) => withValues(simpleOf(command)));
    const [only] = all;
    const script = all.length === 1 && only !== undefined ? scriptAlone(only) : undefined;
    if (script !== undefined && depth < DEEPEST) {
      return stepsIn(parse(script), depth + 1, variables);
    }

    const own = all.every(isSkipped) ? undefined : pipelineStep(all.filter((one) => !isSkipped(one)));
    const inner = commands.flatMap(within);
    if (own === undefined) {
      return inner;
    }
    if (own._tag === "Runs" && own.weight === "says") {
      return [own, ...inner];
    }
    return own._tag === "Runs" && own.weight === "does" ? [own] : [own, ...inner.filter(isDoing)];
  };

  const visit = (node: SyntaxNode): ReadonlyArray<Step> => {
    if (node.type === "Command") {
      for (const one of node.name === undefined ? node.prefix : []) {
        if (one.type === "Assignment" && one.value.type === "Word" && isPlain(one.value)) {
          variables.set(one.name, [one.value.value]);
        }
      }
      return ofCommands([node]);
    }

    if (node.type === "Pipeline") {
      const commands = node.commands.filter((one) => one.type === "Command");
      return commands.length === node.commands.length
        ? ofCommands(commands)
        : node.commands.flatMap((one) =>
            one.type === "Command" && isTrimming(simpleOf(one), false) ? [] : visit(one),
          );
    }

    if (node.type === "For" && node.wordlist?.every(isPlain) === true) {
      variables.set(
        node.name.value,
        node.wordlist.map(({ value }) => value),
      );
    }

    const files = node.type === "Redirected" ? writtenBy(node.redirects) : [];
    return [...within(node), ...(files.length === 0 ? [] : [{ _tag: "Writes", files } as const])];
  };

  return visit(root);
}

const isDoing = (step: Step): boolean => step._tag === "Writes" || (step._tag === "Runs" && step.weight === "does");

/** Files of steps of a kind, where the first one is. */
const together = (steps: ReadonlyArray<Step>, tag: "Reads" | "Writes"): ReadonlyArray<Step> => {
  const files = steps.flatMap((step) => (step._tag === tag ? step.files : []));
  const first = steps.findIndex((step) => step._tag === tag);
  return steps.flatMap((step, index) =>
    step._tag !== tag ? [step] : index === first ? [{ _tag: tag, files } as const] : [],
  );
};

const isChange = (step: Step): boolean =>
  step._tag === "Writes" || (step._tag === "Runs" && (GRAVE.test(step.words) || CHANGES.test(step.words)));

/** What changes something first, and what is only looked at last. */
function told(all: ReadonlyArray<Step>): ReadonlyArray<Step> {
  const has = (weight: string) => (step: Step) => step._tag === "Runs" && step.weight === weight;
  const does = [
    ...all.filter((step) => isDoing(step) && isChange(step)),
    ...all.filter((step) => isDoing(step) && !isChange(step)),
  ];
  const looks = all.filter((step) => step._tag === "Reads" || has("looks")(step));
  const steps = [...(does.length > 0 ? does : all.filter(has("prepares"))), ...looks];
  return together(together(steps.length > 0 ? steps : all.filter(has("says")), "Reads"), "Writes");
}

function stepShown(step: Step, isFirst: boolean, isAlone: boolean): string {
  if (step._tag === "Runs") {
    return isAlone ? step.words : Excerpt.start(step.words, LONGEST_STEP);
  }
  const verb = step._tag === "Reads" ? "read" : "write";
  return `${isFirst ? verb.charAt(0).toUpperCase() + verb.slice(1) : verb} ${listed(step.files)}`;
}

function allShown(steps: ReadonlyArray<Step>, isBehind = false): string {
  const shown = steps.slice(0, MOST_STEPS);
  const more = steps.length - shown.length;
  return [
    ...new Set(shown.map((step, index) => stepShown(step, index === 0 && !isBehind, steps.length === 1))),
    ...(more === 0 ? [] : [`+${more} more`]),
  ].join(" · ");
}

const LEADS_UP_ELSEWHERE =
  /^(?:(?:cd|chdir|pushd|Set-Location|sl)\s[^;&|\n]*(?:;|&&?|$)|(?:@echo off|setlocal|Set-StrictMode\b.*|\$ErrorActionPreference\s*=[^;\n]*;?))\s*/i;

/** The first line that is more than a beginning, of what is not read here. */
function firstTelling(text: string): string {
  let rest = text.trim();
  for (let next = ""; next !== rest;) {
    next = rest;
    rest = rest.replace(LEADS_UP_ELSEWHERE, "");
  }
  return purposeOf(rest) ?? (firstLine(rest, Infinity) || firstLine(text, Infinity));
}

/** What was left open at the end, as of a command that is still being written. */
function isOpenIn(node: SyntaxNode): boolean {
  let isOpen = node.type === "HereDoc" && node.closing === undefined;
  forEachChild(node, (child) => {
    isOpen ||= isOpenIn(child);
  });
  return isOpen;
}

interface Given {
  readonly shell?: string | undefined;
  /** Whether only its beginning is here. */
  readonly isCut?: boolean;
}

/** What a command is about, in a line. */
export function commandLabel(command: string, { shell, isCut = false }: Given = {}): string {
  const label = readsLikeBash(shell) ? inBash(command.trim(), isCut) : firstTelling(command);
  const isMarked = !isCut || label.endsWith("…");
  return showHidden(Excerpt.line(isMarked ? label : `${label} …`)) || "Shell script";
}

function inBash(text: string, isCut: boolean): string {
  const script = parse(text);
  const errors = script.errors ?? [];
  const isOpen = errors.some(({ message }) => /^(?:unterminated|expected)/.test(message));
  if (errors.length > 0 && !isOpen && !isCut) {
    return firstTelling(text);
  }
  const steps = told(stepsIn(script));
  const purpose = purposeOf(text);
  const label =
    purpose === undefined
      ? allShown(steps) || firstLine(text, Infinity)
      : [purpose, allShown(steps.filter(isChange), true)].filter((part) => part !== "").join(" · ");
  return (isOpen || isOpenIn(script)) && !label.endsWith("…") ? `${label} …` : label;
}
