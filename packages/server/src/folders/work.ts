import { readsLikeBash } from "@loft/domain/CommandShell";
import { ownCall } from "@loft/domain/OwnTool";
import type { ToolCall } from "@loft/domain/Thread";
import { WORKSPACE } from "@loft/domain/WorkspaceFile";
import { forEachChild, parse } from "unbash";
import type { CommandArgument, Redirect, SyntaxNode } from "unbash";

import { isFull } from "../environments/paths.ts";
import type { Trace } from "../repositories/Repositories.ts";

/** Something that a call has done to files, by the path that it named: from the folder where commands begin, if not full. */
export interface Deed {
  readonly path: string;
  /**
   * - `file`: one was written.
   * - `run`: a command ran in the folder, and may have changed something.
   * - `commit`: something was done to the history of a checkout.
   * - `worktree`: one was made there.
   * - `gone`: a worktree was removed.
   */
  readonly kind: "file" | "run" | "commit" | "worktree" | "gone";
}

export interface Work {
  /** The environment by its name; the only one there is without it. */
  readonly at: string | undefined;
  readonly deeds: ReadonlyArray<Deed>;
}

/** Programs that only show something. */
const LOOKS = new Set(
  "ls cat head tail less more grep egrep rg ag find fd wc tree stat file pwd echo printf du df which type test true sort uniq cut jq diff cmp realpath basename dirname env date uname whoami sleep cd".split(
    " ",
  ),
);
const GIT_LOOKS = new Set(
  "log status diff show branch blame grep remote rev-parse ls-files ls-tree ls-remote describe shortlog reflog cat-file for-each-ref merge-base config fetch tag stash".split(
    " ",
  ),
);
const GIT_COMMITS = new Set("commit push merge rebase cherry-pick revert am".split(" "));
/** Options of `git` before its command, and of `git worktree add`, that take the next word. */
const TAKES_WORD = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "-b", "-B", "--reason"]);

/** One that a variable is in is of no use as a path. */
const isPath = (word: string | undefined): word is string => word !== undefined && word !== "" && !/[$`*?]/.test(word);
/** Where a line has gone to: nothing is where commands begin, and `null` is somewhere that nobody can tell. */
type Folder = string | null | undefined;
const from = (folder: Folder, path: string): string | null =>
  isFull(path) || folder === undefined ? path : folder === null ? null : `${folder.replace(/\/$/, "")}/${path}`;

/** Each has a shell of its own, and leaves the one around it where that was. */
const OWN_SHELL: ReadonlySet<SyntaxNode["type"]> = new Set(["Subshell", "CommandExpansion", "ProcessSubstitution"]);

/** Without its quotes. */
const textOf = (one: CommandArgument): string => (one.type === "Word" ? one.value : one.text);

/** Whether a file is written with it. `2>&1` names none. */
const writes = ({ operator, target }: Redirect): boolean =>
  operator.includes(">") &&
  target?.value !== "/dev/null" &&
  !(operator === ">&" && /^(?:\d+-?|-)$/.test(target?.value ?? ""));

/** The command of git, where it runs, and the words after it. */
function gitOf(words: ReadonlyArray<string>, folder: Folder) {
  let where = folder;
  let index = 1;
  for (; index < words.length; index += 1) {
    const word = words[index] ?? "";
    if (!word.startsWith("-")) {
      break;
    }
    if (word === "-C") {
      const to = words[index + 1];
      where = isPath(to) ? from(where, to) : null;
    }
    index += TAKES_WORD.has(word) ? 1 : 0;
  }
  return { where, command: words[index] ?? "", rest: words.slice(index + 1) };
}

/** The first word that is no option, nor belongs to one. */
const firstOf = (words: ReadonlyArray<string>) =>
  words.find((word, index) => !word.startsWith("-") && !TAKES_WORD.has(words[index - 1] ?? ""));

/** Where a line of bash goes, what it does to checkouts there, and whether it does nothing but look. */
function deedsIn(line: string, cwd: string | undefined) {
  let folder: Folder = cwd;
  let isLook = true;
  const places: Array<string> = [];
  const deeds: Array<Deed> = [];
  const add = (path: string | null, kind: Deed["kind"]) => {
    if (path !== null) {
      deeds.push({ path, kind });
    }
  };
  const goTo = (path: Folder) => {
    if (path !== null && path !== undefined) {
      places.push(path);
    }
    return path;
  };
  const run = (words: ReadonlyArray<string>) => {
    const [program = ""] = words;
    if (program === "exec") {
      run(words.slice(1));
    } else if (program === "cd") {
      const to = words[1];
      folder = goTo(to === undefined ? "~" : isPath(to) ? from(folder, to) : null);
    } else if (program === "git") {
      const { where, command, rest } = gitOf(words, folder);
      if (where !== folder) {
        goTo(where);
      }
      const worktree = command === "worktree" ? rest[0] : undefined;
      const target = worktree === undefined ? undefined : firstOf(rest.slice(1));
      isLook &&= GIT_LOOKS.has(command) || worktree === "list";
      if (GIT_COMMITS.has(command)) {
        add(from(where, "."), "commit");
      } else if ((worktree === "add" || worktree === "remove") && isPath(target)) {
        add(from(where, target), worktree === "add" ? "worktree" : "gone");
      }
    } else if (program !== "") {
      isLook &&= LOOKS.has(program);
    }
  };
  const visit = (node: SyntaxNode) => {
    const before = folder;
    // What a command is made of first, as `$(…)` runs before it.
    forEachChild(node, visit);
    if (node.type === "Command") {
      run(node.name === undefined ? [] : [node.name.value, ...node.args.map(textOf)]);
    } else if (node.type === "Redirect") {
      isLook &&= !writes(node);
    } else if (OWN_SHELL.has(node.type)) {
      folder = before;
    }
  };
  visit(parse(line));
  return { places, deeds, isLook };
}

/** What a call has done where, as far as its arguments say. Nothing for one that only looks. */
export function workOf(name: string, input: unknown): Work | undefined {
  const call = ownCall(name, input);
  if (call?.tool !== "write" && call?.tool !== "edit" && call?.tool !== "bash") {
    return undefined;
  }
  const { at } = call.given;
  if (at === WORKSPACE) {
    return undefined;
  }
  if (call.tool !== "bash") {
    return { at, deeds: [{ path: call.given.path, kind: "file" }] };
  }
  const { command, cwd, shell } = call.given;
  if (!readsLikeBash(shell)) {
    // Nobody here can read it, so it may have changed something where it ran.
    return cwd === undefined ? undefined : { at, deeds: [{ path: cwd, kind: "run" }] };
  }
  const { deeds, isLook } = deedsIn(command, cwd);
  const all: ReadonlyArray<Deed> = [
    ...deeds,
    ...(cwd === undefined || isLook ? [] : [{ path: cwd, kind: "run" } as const]),
  ];
  return all.length === 0 ? undefined : { at, deeds: all };
}

/** Where a call has been, as far as its arguments say, also one that only looks. */
export function traceOf({ name, arguments: input }: Pick<ToolCall, "name" | "arguments">): Trace | undefined {
  const call = ownCall(name, input);
  if (call?.tool !== "read" && call?.tool !== "write" && call?.tool !== "edit" && call?.tool !== "bash") {
    return undefined;
  }
  const { at } = call.given;
  if (at === WORKSPACE) {
    return undefined;
  }
  if (call.tool !== "bash") {
    return { at, paths: [call.given.path] };
  }
  const { command, cwd, shell } = call.given;
  const places = readsLikeBash(shell) ? deedsIn(command, cwd).places : [];
  const paths = [...new Set([...(cwd === undefined ? [] : [cwd]), ...places])];
  return paths.length === 0 ? undefined : { at, paths };
}
