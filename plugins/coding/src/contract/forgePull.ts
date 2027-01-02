import { PicturePlace, onlyWritten } from "@loft/domain/LineComment";
import { Folds } from "@loft/domain/Repository";
import * as Listed from "@loft/utils/Listed";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Schema from "effect/Schema";

import { CommitRef, ItemRef, Label, Person, RepositoryRef, itemFields } from "./forgeBase.ts";
import { Check, Checked, Entry, Reviewed } from "./forgeReview.ts";

export const PullState = Schema.Literals(["draft", "open", "merged", "closed"]);
export type PullState = typeof PullState.Type;

/** Also of an issue. */
export const isOver = (state: PullState): boolean => state === "merged" || state === "closed";

/** Which one it is of several that stand on each other: each goes into the branch of the one below it. */
export const StackPlace = Schema.Struct({
  /** The same for all of them, within their repository. */
  id: Schema.Int,
  /** The lowest is 1. */
  position: Schema.Int,
  size: Schema.Int,
});
export type StackPlace = typeof StackPlace.Type;

/** A pull request as lists have it. */
export const PullItem = Schema.Struct({
  ...itemFields,
  state: PullState,
  /** The branch with the changes, and the one it goes into. */
  head: Schema.String,
  base: Schema.String,
  /** None on hosts that have no stacks, as of one that is in none. */
  stack: Schema.optionalKey(StackPlace),
});
export type PullItem = typeof PullItem.Type;

export const MergeMethod = Schema.Literals(["merge", "squash", "rebase"]);
export type MergeMethod = typeof MergeMethod.Type;

/** `queued` where the host only merges it later, if at all: once those before it are in. */
export const MergeOutcome = Schema.Literals(["merged", "queued"]);
export type MergeOutcome = typeof MergeOutcome.Type;

/** One of a stack. */
export const Layer = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  state: PullState,
  head: Schema.String,
  /** None if there are none, and while nobody asked. */
  checked: Schema.NullOr(Checked),
});
export type Layer = typeof Layer.Type;

export const Stack = Schema.Struct({
  ...StackPlace.fields,
  /** The branch that all of it goes into in the end. */
  base: Schema.String,
  /** From the lowest up, also those that are merged. */
  layers: Schema.Array(Layer),
});
export type Stack = typeof Stack.Type;

export const Pull = Schema.Struct({
  ...PullItem.fields,
  body: Schema.String,
  /** The last commit. */
  commit: Schema.String,
  commits: Schema.NullOr(Schema.Int),
  files: Schema.Int,
  /** Lines; none where the host does not count them. */
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  reviewed: Schema.NullOr(Reviewed),
  reviewers: Schema.Array(Person),
  assignees: Schema.Array(Person),
  /** `blocked` by a rule of the repository, such as a review that is missing. */
  merging: Schema.Literals(["possible", "conflicts", "blocked", "unknown"]),
  /** How the repository and the rules of its base let one merge it. The first one is taken where nobody says how. */
  methods: Schema.Array(MergeMethod),
  /** Its host does not say all about what is allowed, so it may refuse some of `methods`. */
  areMethodsGuessed: Schema.optionalKey(Schema.Boolean),
  stack: Schema.optionalKey(Stack),
  checks: Schema.Array(Check),
  entries: Schema.Array(Entry),
  /** Whether its branch is in another repository. */
  isFromFork: Schema.optionalKey(Schema.Boolean),
  /** Its base has commits that it needs before it can be merged, by a rule of the repository. */
  isBehind: Schema.optionalKey(Schema.Boolean),
  /** How its host merges it by itself, once nothing is in the way. */
  mergesBy: Schema.optionalKey(MergeMethod),
});
export type Pull = typeof Pull.Type;

/** The page of the host where that is changed, for an account that may. */
const settings = Schema.optionalKey(Schema.String);
/** Whether its host would merge one automatically, once nothing is in the way. */
export const PullTerms = Schema.Union([
  Schema.TaggedStruct("CanWait", {}),
  /** The repository does not allow it. */
  Schema.TaggedStruct("TurnedOff", { settings }),
  /** All that the rules ask for is there, if they ask for anything, so there is nothing that the host would wait for. */
  Schema.TaggedStruct("NothingMissing", { settings }),
  /** The host refuses it, and does not say why. */
  Schema.TaggedStruct("NotNow", {}),
]);
export type PullTerms = typeof PullTerms.Type;

/** The branch of one that is over: its last commit, or nothing if it is deleted. */
export const HeadBranch = Schema.Struct({ commit: Schema.NullOr(Schema.String) });
export type HeadBranch = typeof HeadBranch.Type;

/** What the account has noted of a file: that it has seen it, or that it is another one since. */
export const Seen = Schema.Literals(["seen", "changed"]);
export type Seen = typeof Seen.Type;

export const SeenFile = Schema.Struct({ path: Schema.String, seen: Seen });
export type SeenFile = typeof SeenFile.Type;

/** A workflow that runs the code of a fork only once somebody lets it. */
export const WaitingRun = Schema.Struct({ id: Schema.Int, name: Schema.String, url: Schema.String });
export type WaitingRun = typeof WaitingRun.Type;

/** An open one in a list over all repositories, as somebody has to do with it. */
export const MyPull = Schema.Struct({
  ref: ItemRef,
  url: Schema.String,
  title: Schema.String,
  /** None for their own. */
  author: Schema.NullOr(Person),
  updatedAt: Schema.Finite,
  state: PullState,
  labels: Schema.Array(Label),
  // Hosts do not say all of it in such a list.
  head: Schema.NullOr(Schema.String),
  /** `null` if there are none. */
  checked: Schema.optionalKey(Schema.NullOr(Checked)),
  reviewed: Schema.optionalKey(Schema.NullOr(Reviewed)),
  merging: Pull.fields.merging,
  stack: PullItem.fields.stack,
  /** Their review is asked for, it is their own, or they have to do with it in another way. */
  why: Schema.Literals(["asked", "own", "other"]),
});
export type MyPull = typeof MyPull.Type;

export const PullFile = Schema.Struct({
  path: Schema.String,
  /** What it was called. */
  from: Schema.NullOr(Schema.String),
  kind: Schema.Literals(["Added", "Modified", "Deleted", "Renamed"]),
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  /** Its hunks, as git writes them; none for what is not text, or too long. */
  patch: Schema.NullOr(Schema.String),
  /** One that has it so, or still has one that is deleted, if the host says it. */
  commit: Schema.optionalKey(Schema.String),
  /** By which its host knows what is in it, or was in one that is deleted. Not all hosts say it. */
  blob: Schema.optionalKey(Schema.String),
  /** The commit that the changes begin at, if the host says it. */
  before: Schema.optionalKey(Schema.String),
  folds: Schema.optionalKey(Folds),
});
export type PullFile = typeof PullFile.Type;

/** Two trees, even when neither commit is an ancestor of the other. */
export const CommitRange = Schema.Struct({ before: CommitRef.fields.commit, after: CommitRef.fields.commit });
export type CommitRange = typeof CommitRange.Type;

export const Push = Schema.Struct({ ...CommitRange.fields, at: Schema.Finite, title: Schema.String });
export type Push = typeof Push.Type;

export const Comparison = Schema.Struct({ files: Schema.Array(PullFile), isCut: Schema.Boolean });
export type Comparison = typeof Comparison.Type;

/** A file of a repository as it is with a commit. */
export const FileRef = Schema.Struct({
  ...RepositoryRef.fields,
  commit: CommitRef.fields.commit,
  path: Schema.NonEmptyString.check(Schema.makeFilter(UrlPath.canHold, { message: "`.` and `..` are no names" })),
  blob: Schema.optionalKey(CommitRef.fields.commit),
});
export type FileRef = typeof FileRef.Type;

/** What is in it. */
export const WholeFile = Schema.Union([
  Schema.TaggedStruct("Text", { text: Schema.String }),
  Schema.TaggedStruct("Other", { why: Schema.Literals(["large", "noText"]) }),
]);
export type WholeFile = typeof WholeFile.Type;

/** A line that was removed is `old`, and all others are `new`. */
const PlacedLine = Schema.Struct({
  side: Schema.Literals(["old", "new"]),
  number: Schema.Int,
  /** What it was before the changes, for one that is in both. */
  before: Schema.NullOr(Schema.Int),
});

const placeInPull = {
  commit: Schema.String,
  path: Schema.NonEmptyString,
  /** What the file was called. */
  from: Schema.NullOr(Schema.String),
};
const noLine = onlyWritten(Schema.Struct({ ...PlacedLine.fields, number: Schema.Literal(0) }), {
  side: "new",
  number: 0,
  before: null,
});
const onFile = { ...placeInPull, first: noLine, last: noLine };
/**
 * Which lines of a pull request a comment is about, as they are with this commit, which place in a picture, or which file
 * as a whole: that is written as line 0, as an older Loft knows only lines.
 */
export const CodePlace = Schema.Union([
  Schema.Struct({ _tag: Schema.tagDefaultOmit("Place"), ...onFile, place: PicturePlace }),
  Schema.Struct({ _tag: Schema.tagDefaultOmit("File"), ...onFile }),
  Schema.Struct({ _tag: Schema.tagDefaultOmit("Lines"), ...placeInPull, first: PlacedLine, last: PlacedLine }),
]);
export type CodePlace = typeof CodePlace.Type;
export type CodeLines = Extract<CodePlace, { readonly _tag: "Lines" }>;

/** A commit with what it changes. It stays as it is for good. */
export const Commit = Schema.Struct({
  ref: CommitRef,
  /** All of it. */
  id: Schema.String,
  url: Schema.String,
  title: Schema.String,
  /** The message without its title. */
  body: Schema.String,
  author: Schema.NullOr(Person),
  at: Schema.Finite,
  /** Lines; none where the host does not count them. */
  added: Schema.NullOr(Schema.Int),
  removed: Schema.NullOr(Schema.Int),
  files: Schema.Array(PullFile),
  /** Whether the host has more files than these. */
  isCut: Schema.Boolean,
});
export type Commit = typeof Commit.Type;

/** The open ones below one of a stack, which are merged with it. */
export const mergedWith = (number: number, stack: Stack | undefined): ReadonlyArray<number> => {
  const layers = stack?.layers ?? [];
  return layers
    .slice(
      0,
      Math.max(
        0,
        layers.findIndex((layer) => layer.number === number),
      ),
    )
    .flatMap((layer) => (isOver(layer.state) ? [] : [layer.number]));
};

/** The topmost open pull request of a stack and how many open ones merge with it, if at least two are open. */
export const stackMergeTarget = (stack: Stack): { readonly top: Layer; readonly count: number } | undefined => {
  const open = stack.layers.filter((layer) => !isOver(layer.state));
  const top = open.at(-1);
  return top === undefined || open.length < 2 ? undefined : { top, count: open.length };
};

const listed = (numbers: ReadonlyArray<number>, ref: ItemRef, nameOne: (ref: ItemRef) => string) =>
  Listed.and(numbers.map((number) => nameOne({ ...ref, number })));

/** What else a merge does: `Merges #359 and #360 too`. */
export const mergesToo = (
  { ref, stack }: Pick<Pull, "ref" | "stack">,
  nameOne: (ref: ItemRef) => string,
): string | undefined => {
  const others = mergedWith(ref.number, stack);
  return others.length === 0 ? undefined : `Merges ${listed(others, ref, nameOne)} too`;
};

/** What else it does to take its stack apart. */
export const unstacksToo = (
  { ref, stack }: Pick<Pull, "ref" | "stack">,
  nameOne: (ref: ItemRef) => string,
): string | undefined => {
  const others = (stack?.layers ?? []).flatMap(({ number, state }) =>
    number === ref.number || isOver(state) ? [] : [number],
  );
  return others.length === 0 ? undefined : `Takes ${listed(others, ref, nameOne)} out of the stack too`;
};

interface InStack {
  readonly ref: ItemRef;
  readonly stack?: StackPlace | undefined;
  readonly address?: string | undefined;
}

export const inStacks = <One>(all: ReadonlyArray<One>, of: (one: One) => InStack): ReadonlyArray<One> =>
  stackBlocks(all, of).flat();

/** Those of a stack stand together from the lowest up, where the first of them was. */
export const stackBlocks = <One>(all: ReadonlyArray<One>, of: (one: One) => InStack) =>
  [
    ...Map.groupBy(all, (one) => {
      const { ref, stack, address } = of(one);
      return stack === undefined ? one : `${address ?? ref.accountId} ${ref.repository.toLowerCase()} ${stack.id}`;
    }).values(),
  ].map((together) =>
    together.toSorted((one, other) => (of(one).stack?.position ?? 0) - (of(other).stack?.position ?? 0)),
  );

/** What a message has before its first line break is its title. */
export function splitMessage(message: string): Pick<Commit, "title" | "body"> {
  const [title = "", ...rest] = message.trim().split(/\r?\n/);
  return { title, body: rest.join("\n").trim() };
}
