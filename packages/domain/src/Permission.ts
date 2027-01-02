import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { ownActionKind } from "./Access.ts";
import type { Action } from "./Access.ts";
import { Category } from "./Category.ts";
import { allOf, CredentialRef, storeOf } from "./Credential.ts";
import { ENV, everyOf, refOf, TEMPLATE } from "./Equipment.ts";
import { isVague, placeOf, roleOf } from "./KeyUse.ts";
import type { KeyUse } from "./KeyUse.ts";

// What agents may do: policies say it in lines, and this is the one place that knows which of them counts.

/**
 * What is said of a thing. `allow` and `ask` are soft: the nearer place has the word. The others are hard, and nothing
 * loosens them. `sandbox` is for commands alone: at once, and nothing of them stays.
 */
export const Word = Schema.Literals(["allow", "ask", "always", "sandbox", "never"]);
export type Word = typeof Word.Type;

/** What Loft has itself. */
export const Own = Schema.Literals([
  "files.read",
  "files.change",
  "commands",
  /** Beside the three above, for what is done on a whole computer. */
  "computers",
  /** Environments, equipment and events. */
  "bring",
  /** Threads that are there or that it starts in a project there is. */
  "threads",
  "thread.search",
  "thread.read",
  "thread.send",
  "thread.escalate",

  "projects",
  "credentials.use",
  "credentials.see",
  "credentials.add",
]);
export type Own = typeof Own.Type;

const target = Schema.optionalKey(Schema.NonEmptyString);
/** What a line speaks of. */
export const Thing = Schema.Union([
  Schema.TaggedStruct("Tools", { category: Category }),
  /** Those of a server, or of a set of a plugin. */
  Schema.TaggedStruct("Set", { set: Schema.NonEmptyString, category: Schema.optionalKey(Category) }),
  /**
   * By its set: `tracker/create_issue`. With a target it is for that alone, such as an address, and with a group for all
   * targets that people have put into that: the hosts of `Production`.
   */
  Schema.TaggedStruct("Tool", {
    tool: Schema.NonEmptyString,
    target,
    group: Schema.optionalKey(Schema.NonEmptyString),
  }).check(
    Schema.makeFilter((one) => one.target === undefined || one.group === undefined || "One of a group is no group"),
  ),
  Schema.TaggedStruct("Equipment", { ref: Schema.NonEmptyString }),
  /** For all that it is used for, or for one role of it, or at one place: `git@github.com`. */
  Schema.TaggedStruct("Credential", {
    ref: CredentialRef,
    role: Schema.optionalKey(Schema.Literals(["signIn", "commits", "files", "decrypt", "fill"])),
    place: Schema.optionalKey(Schema.NonEmptyString),
  }),
  Schema.TaggedStruct("Own", { what: Own, target }),
]);
export type Thing = typeof Thing.Type;

export const Line = Schema.Struct({ thing: Thing, word: Word }).check(
  Schema.makeFilter(
    ({ thing, word }) =>
      word !== "sandbox" || (thing._tag === "Own" && thing.what === "commands") || "Only commands run in a sandbox",
  ),
);
export type Line = typeof Line.Type;

const isCategory = Schema.is(Category);

/** What is done, from the thing itself to all that is like it. */
export type Chain = readonly [Thing, ...ReadonlyArray<Thing>];

/** Who says something, for people. */
export const Speaker = Schema.Struct({
  /**
   * `usual` is for what this one is by itself, such as a server that is brought in on demand, and `set` for what is said
   * of tools where they are set up.
   */
  kind: Schema.Literals(["basics", "usual", "set", "policy", "level", "hand"]),
  name: Schema.String,
});
export type Speaker = typeof Speaker.Type;
/** All that is said in one place. */
export interface Saying {
  readonly by: Speaker;
  readonly lines: ReadonlyArray<Line>;
  /** Tools, by their sets, that are asked about here, in the place of all that the lines say of them. */
  readonly asks?: ReadonlyArray<string>;
}

const own = (what: Own, at?: string): Chain =>
  at === undefined || at === ""
    ? [{ _tag: "Own", what }]
    : [
        { _tag: "Own", what, target: at },
        { _tag: "Own", what },
      ];
export const toolChain = (tool: string, category: Category, at?: string, group?: OfTool["group"]): Chain => {
  const [set = tool] = tool.split("/");
  const all: ReadonlyArray<Thing> = [
    { _tag: "Set", set, category },
    { _tag: "Set", set },
    { _tag: "Tools", category },
  ];
  return at === undefined || at === ""
    ? [{ _tag: "Tool", tool }, ...all]
    : [
        { _tag: "Tool", tool, target: at },
        ...(typeof group === "string" ? [group] : (group ?? [])).map((one): Thing => ({
          _tag: "Tool",
          tool,
          group: one,
        })),
        { _tag: "Tool", tool },
        ...all,
      ];
};
/** A credential, whatever is done with it. */
export const credentialChain = (ref: CredentialRef): Chain => [
  { _tag: "Credential", ref },
  { _tag: "Credential", ref: allOf(storeOf(ref)) },
];

/** What a key is used for. */
export const keyChain = (ref: CredentialRef, use: KeyUse): Chain => {
  const role = roleOf(use);
  return [
    { _tag: "Credential", ref, place: placeOf(use) },
    { _tag: "Credential", ref, role },
    { _tag: "Credential", ref },
    { _tag: "Credential", ref: allOf(storeOf(ref)), role },
    { _tag: "Credential", ref: allOf(storeOf(ref)) },
    ...own("credentials.use", role),
  ];
};

/** One of a plugin's tools, or of a server's. */
export interface OfTool {
  readonly tool: string;
  readonly category: Category;
  /** What people have put the target into, together with others. Of several, the nearest first. */
  readonly group?: string | ReadonlyArray<string> | undefined;
}

/** The chain of an action. What a tool does has its category, which only who offers the tool can say. */
export function chainOf({ kind, target: at }: Pick<Action, "kind" | "target">, of?: OfTool): Chain {
  switch (ownActionKind(kind)) {
    case "environment.attach":
      return [{ _tag: "Equipment", ref: refOf(ENV, at) }, ...own("bring")];
    case "equipment.take":
      return [{ _tag: "Equipment", ref: at }, ...own("bring")];
    case "environment.create":
      return [
        { _tag: "Own", what: "bring", target: `${TEMPLATE}/${at}` },
        { _tag: "Own", what: "bring", target: everyOf(TEMPLATE) },
        ...own("bring"),
      ];
    case "event.subscribe":
      return own("bring", `event/${at}`);
    // What the person counts on is not for somebody else to end.
    case "event.unsubscribe":
      return toolChain("loft/end_subscription", "write");
    case "credential.use":
      return [...credentialChain(CredentialRef.make(at)), ...own("credentials.use")];
    case "credential.reveal":
      return own("credentials.see", at);
    case "credential.add":
      return own("credentials.add", at);
    case "project.start":
      return own("projects", at);
    case "thread.search":
      return own("thread.search", at);
    case "thread.read":
      return own("thread.read", at);
    case "thread.send":
      return own("thread.send", at);
    case "thread.escalate":
      return own("thread.escalate", at);
    case "thread.tell":
    case "thread.start":
    case "thread.stop":
      return own("threads", at);
    case "command.run":
    // Into a shell it is the same.
    case "command.type":
    // What an agent starts does what it is told, as a shell does.
    case "server.connect":
    case "server.call":
      return own("commands", at);
    case "server.reach":
    case "server.add":
      return own("bring", `server/${at}`);
    case "file.read":
      return own("files.read", at);
    case "file.write":
      return own("files.change", at);
    case "tool.call":
      return toolChain(at, of?.category ?? "write");
    // Of a plugin's own there is always a tool.
    case undefined:
      return toolChain(of?.tool ?? kind, of?.category ?? "dangerous", at, of?.group);
  }
}

const STRICT: ReadonlyArray<Word> = Word.literals;
export const isAsStrict = (one: Word, other: Word): boolean => STRICT.indexOf(one) >= STRICT.indexOf(other);
const isStricter = (one: Word, other: Word): boolean => STRICT.indexOf(one) > STRICT.indexOf(other);
export const isHard = (word: Word): boolean => word !== "allow" && word !== "ask";

export interface Said {
  readonly word: Word;
  readonly by: Speaker;
  /** What the line that counts speaks of. */
  readonly thing: Thing;
}
/** The first of the strictest. */
export const strictest = <One extends { readonly word: Word }>(all: ReadonlyArray<One>): One | undefined =>
  all.reduce<One | undefined>(
    (found, one) => (found === undefined || isStricter(one.word, found.word) ? one : found),
    undefined,
  );

/**
 * What holds where something is done for a work that several places have a say in: where its thread is, and where those
 * are that it was begun from. Leave adds up, so any place that allows it does. Limits add up too.
 */
export const addedUp = (all: ReadonlyArray<Said>): Said | undefined =>
  strictest(all.filter(({ word }) => isHard(word))) ?? all.find(({ word }) => word === "allow") ?? all[0];

const BETWEEN_THREADS: ReadonlySet<Own> = new Set(["thread.search", "thread.read", "thread.send", "thread.escalate"]);
/**
 * The same of what one place may allow by default alone, as Full access does of a search: what the person said of it in any
 * of these places counts before that.
 */
export const addedUpFor = ([itself]: Chain, all: ReadonlyArray<Said>): Said | undefined => {
  const said = all.filter(({ by }) => by.kind !== "basics" && by.kind !== "usual");
  return addedUp(itself._tag === "Own" && BETWEEN_THREADS.has(itself.what) && said.length > 0 ? said : all);
};

/** What lines say of a thing itself or of what it is one of, each with how far that is from it. */
const found = (chain: Chain, { by, lines, asks = [] }: Saying): ReadonlyArray<Said & { readonly far: number }> => {
  const saidOf = (all: ReadonlyArray<Line>) =>
    all.flatMap(({ thing, word }) => {
      const far = chain.findIndex((one) => Equal.equals(one, thing));
      return far === -1 ? [] : [{ word, by, thing, far }];
    });
  const asked = saidOf(asks.map((tool): Line => ({ thing: { _tag: "Tool", tool }, word: "ask" })));
  return asked.length > 0 ? asked : saidOf(lines);
};

/**
 * What holds for something that is done. `places` go from the farthest to the nearest, where those that are equally
 * near are one list. A hard word counts wherever it is said, and else the nearest place that says anything: there the
 * line that speaks of it most exactly, and of several the strictest.
 */
export function wordOf(chain: Chain, places: ReadonlyArray<ReadonlyArray<Saying>>): Said | undefined {
  const all = places.map((place) => place.flatMap((saying) => found(chain, saying)));
  const hard = strictest(all.flat().filter(({ word }) => isHard(word)));
  if (hard !== undefined) {
    return hard;
  }
  const nearest = all.findLast((place) => place.length > 0) ?? [];
  const least = Math.min(...nearest.map(({ far }) => far));
  return strictest(nearest.filter(({ far }) => far === least));
}

/**
 * What a person can speak of where they are asked about something: itself, all that it is one of, and what the line that
 * has it asked speaks of. A thing of all tools, or of all that a store keeps, is there only if that has it asked.
 */
export const stepsOf = (chain: Chain, asking: Thing): ReadonlyArray<Thing> => {
  const [itself] = chain;
  return chain.filter(
    (thing) =>
      Equal.equals(thing, asking) ||
      (thing._tag !== "Tools" &&
        (itself._tag !== "Credential" || (thing._tag === "Credential" && thing.ref === itself.ref))),
  );
};

/** Whether a leave was meant for this use of a key: not for a host that nobody knows, unless it names that very use. */
export const isMeantFor = (use: KeyUse, { by, thing }: Said): boolean =>
  !isVague(use) || by.kind === "level" || (thing._tag === "Credential" && thing.place !== undefined);

/** The same said of several things. */
export const saying = (word: Word, ...things: ReadonlyArray<Own | Category>): ReadonlyArray<Line> =>
  things.map((one): Line => ({
    thing: isCategory(one) ? { _tag: "Tools", category: one } : { _tag: "Own", what: one },
    word,
  }));

/** A sandbox reaches nothing of the person's, and how many are awake has a limit. */
export const FREE_SANDBOXES: Line = { thing: { _tag: "Own", what: "bring", target: everyOf(TEMPLATE) }, word: "allow" };

/** What holds where nobody says anything. It is the farthest place, and always there. */
export const BASICS: Saying = {
  by: { kind: "basics", name: "Basics" },
  lines: [
    ...saying("allow", "read", "write", "files.read", "files.change", "commands", "computers", "threads"),
    ...saying("ask", "thread.search", "thread.read", "thread.send", "thread.escalate"),
    ...saying("ask", "dangerous", "bring", "projects", "credentials.use", "credentials.see", "credentials.add"),
    { thing: { _tag: "Own", what: "credentials.use", target: "commits" }, word: "allow" },
    FREE_SANDBOXES,
  ],
};
/** The same where a sandbox is asked for as all else that is brought in, unless somebody says otherwise. */
export const askingForSandboxes = (basics: Saying): Saying => ({
  ...basics,
  lines: basics.lines.filter((line) => line !== FREE_SANDBOXES),
});
const BEYOND_FAMILY = saying("allow", "thread.search", "thread.read");
/** The same where agents look beyond the family of their project unasked, unless somebody says otherwise. */
export const lookingBeyondFamily = (basics: Saying): Saying => ({
  ...basics,
  lines: basics.lines.map((line) => BEYOND_FAMILY.find(({ thing }) => Equal.equals(thing, line.thing)) ?? line),
});
