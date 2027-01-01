import * as PosixPath from "@loft/utils/PosixPath";

import type { Action, PluginAction } from "./Access.ts";
import { allOf, plainNameOf, CredentialRef, storeOf } from "./Credential.ts";
import { everyOf, kindOf, MCP, nameOf, TEMPLATE } from "./Equipment.ts";
import { THREAD_SET } from "./McpServer.ts";
import type { Own, Thing, Word } from "./Permission.ts";
import type { FolderAsk } from "./Request.ts";

// What policies and requests say, for people.

/** What Loft has itself, in words. */
export const OWN: Readonly<Record<Own, string>> = {
  "files.read": "Read files",
  "files.change": "Change files",
  commands: "Run commands",
  computers: "Work on a computer",
  bring: "Add equipment",
  "thread.search": "Search outside the project family",
  "thread.read": "Read outside the project family",
  "thread.send": "Send work outside the project family",
  "thread.escalate": "Send work to an agent with more permissions",
  threads: "Write to, start and stop other threads",
  projects: "Start projects",
  "credentials.use": "Use credentials",
  "credentials.see": "See the value of credentials",
  "credentials.add": "Add credentials",
};
type OfOwn = Extract<Thing, { readonly _tag: "Own" }>;
/** To people, making a sandbox is not adding equipment. */
const sandboxesOf = ({ what, target }: OfOwn): string | undefined =>
  what !== "bring" || target === undefined || kindOf(target) !== TEMPLATE
    ? undefined
    : target === everyOf(TEMPLATE)
      ? "new sandboxes"
      : `new sandboxes from ${nameOf(target)}`;
export const describeOwn = (thing: OfOwn): string =>
  sandboxesOf(thing)?.replace("new", "New") ??
  (thing.target === undefined ? OWN[thing.what] : `${OWN[thing.what]}: ${thing.target}`);
/** Loft's own tools that people make rules of by what they do, and not by their names. */
export const CHANGE_SANDBOXES = "loft/change_environment";
type OfTool = Extract<Thing, { readonly _tag: "Tool" }>;
export const describeOwnTool = ({ tool }: OfTool): string | undefined =>
  tool === CHANGE_SANDBOXES ? "Change sandboxes" : undefined;
export const WORDS: Readonly<Record<Word, string>> = {
  allow: "Allow",
  ask: "Ask",
  always: "Always ask",
  sandbox: "Isolated",
  never: "Never",
};
export const CATEGORIES = {
  read: "Tools that read",
  write: "Tools that write",
  dangerous: "Dangerous tools",
} as const;
const ROLES = {
  signIn: "signing in",
  commits: "commits",
  files: "signing files",
  decrypt: "decrypting files",
  fill: "filling in logins",
} as const;

export function describeCredential({ ref, role, place }: Extract<Thing, { readonly _tag: "Credential" }>): string {
  const store = storeOf(ref);
  const name = ref === allOf(store) ? `All of ${store}` : plainNameOf(ref);
  const at = place ?? (role === undefined ? undefined : ROLES[role]);
  return at === undefined ? name : `${name} for ${at}`;
}

/** How words that are not Loft's own are written among those that are, such as names and titles. */
export type Foreign = (text: string) => string;
export const unchanged: Foreign = (text) => text;

/** What people call the MCP server or the plugin with this name. */
export type Called = (set: string) => string;
const setName = (set: string, called: Called) =>
  set === THREAD_SET ? "MCP servers that agents connected" : called(set);
const instanceName = (ref: string, called: Called) => (kindOf(ref) === MCP ? called(nameOf(ref)) : nameOf(ref));
/** After the name of a tool: what of its targets a line is for, if it is not for all. */
export const targetOf = ({ target, group }: Pick<OfTool, "target" | "group">) =>
  target !== undefined ? `: ${target}` : group !== undefined ? `: all of ${group}` : "";

/** A tool by its set: `tracker/create_issue`, or `Harbour · create_issue` where people call that otherwise. */
function toolName(tool: string, called: Called): string {
  const [set = "", ...rest] = tool.split("/");
  return called(set) === set ? tool : `${called(set)} · ${rest.join("/")}`;
}

/** What a line speaks of. */
export function describeThing(thing: Thing, called: Called = unchanged): string {
  switch (thing._tag) {
    case "Tools":
      return CATEGORIES[thing.category];
    case "Set":
      return `${thing.category === undefined ? "All tools" : CATEGORIES[thing.category]} on ${setName(thing.set, called)}`;
    case "Tool":
      return describeOwnTool(thing) ?? `${toolName(thing.tool, called)}${targetOf(thing)}`;
    case "Equipment":
      return instanceName(thing.ref, called);
    case "Credential":
      return describeCredential(thing);
    case "Own":
      return describeOwn(thing);
  }
}

const at = (noun: string) => (target: string) => `${noun} in ${target}`;
const NOUNS: Readonly<Record<Own, { readonly all: string; readonly one: (target: string) => string }>> = {
  "files.read": { all: "reading files", one: at("reading files") },
  "files.change": { all: "changing files", one: at("changing files") },
  commands: { all: "commands", one: at("commands") },
  computers: { all: "work on a computer", one: at("work") },
  bring: { all: "adding equipment", one: (target) => `adding ${nameOf(target)}` },
  "thread.search": { all: "search outside the project family", one: at("search outside the project family") },
  "thread.read": { all: "read outside the project family", one: at("read outside the project family") },
  "thread.send": { all: "send work outside the project family", one: at("send work outside the project family") },
  "thread.escalate": {
    all: "send work to an agent with more permissions",
    one: at("send work to an agent with more permissions"),
  },
  threads: { all: "work in other threads", one: at("work in threads") },
  projects: { all: "starting projects", one: at("starting projects") },
  "credentials.use": { all: "using credentials", one: (target) => `using ${target}` },
  "credentials.see": {
    all: "seeing the value of credentials",
    one: (target) => `seeing the value of ${plainNameOf(CredentialRef.make(target))}`,
  },
  "credentials.add": {
    all: "adding credentials",
    one: (target) => `adding ${plainNameOf(CredentialRef.make(target))}`,
  },
};

const thingInSentence = (thing: Thing, called: Called): string => {
  switch (thing._tag) {
    case "Tools":
      return CATEGORIES[thing.category].toLowerCase();
    case "Set":
      return thing.category === undefined
        ? `all tools on ${setName(thing.set, called)}`
        : `${CATEGORIES[thing.category].toLowerCase()} on ${setName(thing.set, called)}`;
    case "Tool": {
      if (thing.tool === CHANGE_SANDBOXES) {
        return "changing sandboxes";
      }
      const name = thing.tool.slice(thing.tool.indexOf("/") + 1);
      const { target, group } = thing;
      return target !== undefined
        ? `${name} for ${target}`
        : group !== undefined
          ? `${name} for all of ${group}`
          : name;
    }
    case "Equipment":
      return `adding ${instanceName(thing.ref, called)}`;
    case "Credential":
      return describeCredential(thing);
    case "Own":
      return (
        sandboxesOf(thing) ?? (thing.target === undefined ? NOUNS[thing.what].all : NOUNS[thing.what].one(thing.target))
      );
  }
};
/** Within a sentence: `create_issue`, `tools that write on tracker`, `commands in studio`. */
export const thingsInSentence = (things: ReadonlyArray<Thing>, called: Called = unchanged): string =>
  things.map((thing) => thingInSentence(thing, called)).join(" and ");

/** What plugins that run say of theirs. */
type Actions = ReadonlyArray<PluginAction>;

/** After "Allow the agent to". */
export function describeAction(
  { kind, target: named, called = named, does: own }: Pick<Action, "kind" | "target" | "called" | "does">,
  actions: Actions,
  foreign: Foreign = unchanged,
): string {
  if (own !== undefined) {
    return foreign(own);
  }
  const target = foreign(called);
  switch (kind) {
    case "environment.attach":
      return `work in ${target}`;
    case "equipment.take":
      return `add ${target}`;
    case "environment.create":
      return `create a sandbox from ${target}`;
    case "credential.use":
      return `use ${target}`;
    case "credential.reveal":
      return `see the value of ${target}`;
    case "credential.add":
      return `add ${target} to the keychain`;
    case "tool.call":
      return `call ${target}`;
    case "event.subscribe":
      return `be woken by ${target}`;
    case "event.unsubscribe":
      return `stop being woken by ${target}`;
    case "project.start":
      return `start a project inside ${target}`;
    case "thread.search":
      return `search outside the project family: ${target}`;
    case "thread.read":
      return `read outside the project family: ${target}`;
    case "thread.send":
      return `send work outside the project family: ${target}`;
    case "thread.escalate":
      return `send work to an agent with more permissions: ${target}`;
    case "thread.tell":
      return `write to threads of ${target}`;
    case "thread.start":
      return `start threads in ${target}`;
    case "thread.stop":
      return `stop threads of ${target}`;
    case "command.run":
      return `run a command in ${target}`;
    case "command.type":
      return `type into a command in ${target}`;
    case "server.connect":
      return `connect to an MCP server in ${target}`;
    case "server.call":
      return `call an MCP server that it connected in ${target}`;
    case "server.reach":
      return `connect to an MCP server at ${target}`;
    case "server.add":
      return `add an MCP server to ${target}`;
    case "file.read":
      return `read a file in ${target}`;
    case "file.write":
      return `change files in ${target}`;
    default: {
      const { does = `do ${foreign(kind)}`, doesTo } = actions.find((one) => one.kind === kind) ?? {};
      return doesTo?.[named] ?? (does.includes("*") ? does.replace("*", () => target) : `${does}: ${target}`);
    }
  }
}

/** Whether it is about bringing something in, which stays then. */
export const isForTaking = ({ kind }: Pick<Action, "kind">): boolean =>
  kind === "equipment.take" || kind === "environment.attach";

/** In a line, for whoever is asked: where the work begins, and not what the agent can reach. */
export const startsIn = ({ home, folders: [first, ...others] }: FolderAsk, foreign: Foreign = unchanged): string => {
  const said = ({ path, isMade }: FolderAsk["folders"][number]) => {
    const short = home !== undefined && PosixPath.isWithin(path, home) ? `~${path.slice(home.length)}` : path;
    return `${foreign(short)}${isMade === true ? ", which it creates" : ""}`;
  };
  return first === undefined
    ? ""
    : [`Starts in ${said(first)}`, ...others.map((one) => `also ${said(one)}`)].join("; ");
};
