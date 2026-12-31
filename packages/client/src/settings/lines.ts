import {
  CATEGORIES,
  CHANGE_SANDBOXES,
  describeCredential,
  describeOwn,
  describeOwnTool,
  targetOf,
} from "@loft/domain/accessWords";
import { Category } from "@loft/domain/Category";
import { allOf, storeOf } from "@loft/domain/Credential";
import type { Credential, CredentialKind, CredentialRef } from "@loft/domain/Credential";
import { ENV, everyOf, kindOf, MCP, nameOf, refOf, SKILL, TEMPLATE } from "@loft/domain/Equipment";
import type { KeyRole } from "@loft/domain/KeyUse";
import { Own } from "@loft/domain/Permission";
import type { Thing } from "@loft/domain/Permission";
import * as SearchWords from "@loft/utils/SearchWords";

// What a line of a policy can speak of, for who writes one.

/** The tools of a server, or of a plugin. */
export interface ToolSet {
  readonly set: string;
  /** Whose they are: a server's name, or a plugin's. */
  readonly title: string;
  readonly isServer: boolean;
  /** Those that are known. */
  readonly tools: ReadonlyArray<string>;
  /** Of a plugin that is asked about each of its equipment by itself: with which tools, and what those are called. */
  readonly byInstance?: {
    readonly tools: ReadonlyArray<string>;
    readonly groups: ReadonlyArray<string>;
    readonly names: ReadonlyArray<string>;
  };
}

interface InWords {
  readonly what: string;
  /** What kind of thing it is, or whose. */
  readonly kind: string;
}

const KINDS: Readonly<Record<string, string>> = { [ENV]: "Environment", [MCP]: "MCP server", [SKILL]: "Skill" };

export function thingInWords(thing: Thing, sets: ReadonlyArray<ToolSet>): InWords {
  const titleOf = (name: string) => sets.find(({ set }) => set === name)?.title ?? name;
  switch (thing._tag) {
    case "Tools":
      return { what: CATEGORIES[thing.category], kind: "Category" };
    case "Set":
      return {
        what: thing.category === undefined ? "All tools" : CATEGORIES[thing.category],
        kind: sets.some(({ set, isServer }) => isServer && set === thing.set)
          ? `MCP server ${titleOf(thing.set)}`
          : titleOf(thing.set),
      };
    case "Tool": {
      const own = describeOwnTool(thing);
      if (own !== undefined) {
        return { what: own, kind: "Loft" };
      }
      const [set = "", ...rest] = thing.tool.split("/");
      const name = rest.join("/");
      return { what: `${name}${targetOf(thing)}`, kind: `Tool of ${titleOf(set)}` };
    }
    case "Equipment":
      return {
        what: kindOf(thing.ref) === MCP ? titleOf(nameOf(thing.ref)) : nameOf(thing.ref),
        kind: KINDS[kindOf(thing.ref)] ?? kindOf(thing.ref),
      };
    case "Credential":
      return { what: describeCredential(thing), kind: "Credential" };
    case "Own":
      return {
        what: describeOwn(thing),
        kind: "Loft",
      };
  }
}

/** Each thing has its own. */
export const keyOfThing = (thing: Thing): string => JSON.stringify(thing, Object.keys(thing).toSorted());

const USED_FOR: Readonly<Record<CredentialKind, ReadonlyArray<KeyRole>>> = {
  secret: [],
  oauth: [],
  login: ["fill"],
  ssh: ["signIn", "commits", "files"],
  gpg: ["commits", "files", "decrypt"],
  age: ["decrypt"],
};

/** All that it is used for, then each of them. */
const thingsOfCredential = (ref: CredentialRef, kind: CredentialKind): ReadonlyArray<Thing> =>
  [undefined, ...USED_FOR[kind]].map((role) =>
    role === undefined ? { _tag: "Credential", ref } : { _tag: "Credential", ref, role },
  );

interface Known {
  readonly sets: ReadonlyArray<ToolSet>;
  readonly environments: ReadonlyArray<{ readonly name: string }>;
  readonly templates: ReadonlyArray<{ readonly name: string }>;
  readonly credentials: ReadonlyArray<Pick<Credential, "ref" | "kind" | "isOfThread">>;
  /** What agents are likely to ask for where the line will hold. */
  readonly likely?: ReadonlyArray<Thing>;
}

interface Group {
  readonly heading: string;
  /** Whether it takes more than the heading to tell whose they are. */
  readonly areOfMany?: true;
  readonly things: ReadonlyArray<Thing>;
}

/** Lines for one of these tools: for each group, and for each by itself. */
const oneByOne = (tool: string, { groups, names }: NonNullable<ToolSet["byInstance"]>): ReadonlyArray<Thing> => [
  ...groups.map((group) => ({ _tag: "Tool", tool, group }) as const),
  ...names.map((target) => ({ _tag: "Tool", tool, target }) as const),
];

/** So many tools are shown at most: the others are found by more words. */
const MOST_TOOLS = 40;

/** All that a line can speak of and that is like the words, but for what is spoken of already. */
export function thingsToAdd(
  { sets, environments, templates, credentials, likely = [] }: Known,
  query: string,
  spokenOf: ReadonlyArray<Thing>,
): ReadonlyArray<Group> {
  const words = SearchWords.of(query);
  const taken = new Set(spokenOf.map(keyOfThing));
  const kept = credentials.filter(({ isOfThread }) => isOfThread !== true);
  const isFound = (thing: Thing) => {
    const { what, kind } = thingInWords(thing, sets);
    return !taken.has(keyOfThing(thing)) && SearchWords.areIn(`${what} ${kind}`, words);
  };
  const first = new Set(likely.map(keyOfThing));
  const found = (things: ReadonlyArray<Thing>) =>
    things.filter((thing) => !first.has(keyOfThing(thing)) && isFound(thing));
  const groups: ReadonlyArray<Group> = [
    { heading: "This project", areOfMany: true, things: likely.filter(isFound) },
    { heading: "Categories", things: found(Category.literals.map((category) => ({ _tag: "Tools", category }))) },
    { heading: "Loft", things: found(Own.literals.map((what) => ({ _tag: "Own", what }))) },
    {
      heading: "MCP servers and plugins",
      areOfMany: true,
      things: found(
        sets.flatMap(({ set }) => [
          { _tag: "Set", set },
          ...Category.literals.map((category): Thing => ({ _tag: "Set", set, category })),
        ]),
      ),
    },
    {
      heading: "Environments",
      things: found(environments.map(({ name }) => ({ _tag: "Equipment", ref: refOf(ENV, name) }))),
    },
    {
      heading: "Sandboxes",
      things: found(
        templates.length === 0
          ? []
          : [
              ...[everyOf(TEMPLATE), ...templates.map(({ name }) => refOf(TEMPLATE, name))].map(
                (target) => ({ _tag: "Own", what: "bring", target }) as const,
              ),
              { _tag: "Tool", tool: CHANGE_SANDBOXES },
            ],
      ),
    },
    {
      heading: "Credentials",
      things: found([
        ...kept.flatMap(({ ref, kind }) => thingsOfCredential(ref, kind)),
        ...Array.from(new Set(kept.map(({ ref }) => allOf(storeOf(ref)))), (ref): Thing => ({
          _tag: "Credential",
          ref,
        })),
      ]),
    },
    {
      heading: "Tools",
      areOfMany: true,
      // There are too many to look through.
      things:
        words.length === 0
          ? []
          : found(
              sets.flatMap(({ set, tools, byInstance }) => [
                ...tools.map((name): Thing => ({ _tag: "Tool", tool: `${set}/${name}` })),
                ...(byInstance === undefined
                  ? []
                  : byInstance.tools.flatMap((name) => oneByOne(`${set}/${name}`, byInstance))),
              ]),
            ).slice(0, MOST_TOOLS),
    },
  ];
  return groups.filter(({ things }) => things.length > 0);
}
