import { levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { About, Fields, Says, Settled } from "../rules.ts";

// What rules say, for people.

type Words = {
  readonly [
    Field in keyof Fields as Field extends "project" | "may" | "writesFirst" | "reportsTo" ? never : Field
  ]: Readonly<Record<Extract<Fields[Field], string>, string>>;
};

export const FIELD_NAMES: Readonly<Record<keyof Fields, string>> = {
  listensTo: "Listens to",
  hears: "Reads",
  goesTo: "Sends to",
  project: "Project",
  may: "Permission level",
  approvals: "Approvals",
  always: "“Always”",
  writesFirst: "Can write first",
  reportsTo: "Hands reports to",
};
export const VALUES: Words = {
  listensTo: { me: "Only me", everybody: "Everyone here" },
  hears: { mentions: "Mentions", everything: "Everything, right away", nothing: "Nothing" },
  goesTo: { newThread: "New thread per mention", placeThread: "One thread for this chat", inbox: "Inbox" },
  approvals: { direct: "In my direct chat", there: "In the same chat", loft: "Only in Loft" },
  always: { loft: "Only in Loft", alsoThere: "Also in the chat" },
};
export const BUNDLED = "Everything, in batches";
export const everyMinutes = (minutes: number): string => {
  const [count, unit] = minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return count === 1 ? `Every ${unit}` : `Every ${count} ${unit}s`;
};
const hearsInWords = (hears: Fields["hears"]): string =>
  typeof hears === "string" ? VALUES.hears[hears] : `${BUNDLED}, ${everyMinutes(hears.minutes).toLowerCase()}`;
/** Of a place, beside a thread for it alone. */
export const CHOSEN_THREAD = "A thread I choose";

/** Whose agents may write without having been asked: nobody's where nothing is said. */
export const WRITERS = { "": "Nobody", Project: "Agents of a project", Thread: "The agent of a thread" } as const;

/** Where reports go if nothing is said. */
export const NOWHERE = "Nowhere";

/** What rules point at in Loft, by its name now. */
export interface Names {
  readonly project: (id: ProjectId) => string;
  readonly thread: (id: ThreadId) => string;
  /** Those that a person has made. */
  readonly levels: ReadonlyArray<Level>;
}
const mayInWords = (may: Fields["may"], { levels }: Pick<Names, "levels">): string =>
  may === "nothing" ? "Nothing" : may === "asOwner" ? "As me" : levelNamed(levels, may).name;
/** What can be chosen for somebody else. */
export const mayOptions = (levels: ReadonlyArray<Level>): ReadonlyArray<readonly [string, string]> => [
  ["nothing", "Nothing"],
  ...levels.map(({ id, name }) => [id, name] as const),
];
const goesToInWords = (goesTo: Fields["goesTo"], names: Names): string =>
  typeof goesTo === "string" ? VALUES.goesTo[goesTo] : `Thread “${names.thread(goesTo.threadId)}”`;

const writersInWords = (writers: Fields["writesFirst"], { project, thread }: Names): string =>
  writers === null
    ? WRITERS[""]
    : writers._tag === "Project"
      ? project(writers.projectId)
      : `Thread “${thread(writers.threadId)}”`;

/** What there is to know of what a field says, where its name does not say it. */
export const meansOf = (
  field: keyof Fields,
  { listensTo, may, approvals, always, goesTo, hears, writesFirst, reportsTo }: Says,
  about: About,
): string | undefined => {
  if (field === "listensTo") {
    return listensTo === undefined
      ? "Until you choose, the bot ignores this chat."
      : listensTo === "everybody"
        ? "Everyone here gets the rules for members."
        : undefined;
  }
  if (field === "hears") {
    return typeof hears === "object"
      ? "Channel messages are sent in batches. Mentions are sent right away."
      : undefined;
  }
  if (field === "goesTo") {
    if (goesTo !== undefined && (about._tag === "Person" || about._tag === "Kind")) {
      return "Doesn’t apply in chats with one thread for everyone.";
    }
    return typeof goesTo === "object"
      ? "The agent also sees messages from the other chats that go to this thread."
      : undefined;
  }
  if (field === "project" && typeof goesTo === "object") {
    return "Only for new threads. An existing thread keeps its own project.";
  }
  if (field === "may") {
    return may === "nothing" ? "The agent does nothing. You are told who wrote to it." : undefined;
  }
  if (field === "writesFirst") {
    return writesFirst?._tag === "Project" ? "Includes projects inside it and its automations." : undefined;
  }
  if (field === "reportsTo") {
    return typeof reportsTo === "string"
      ? "Agents there work on what people here report, with the project's permissions and not this chat's."
      : undefined;
  }
  if (field === "approvals" && approvals === "there") {
    return "Others in the chat can read the request. Only your answer counts.";
  }
  return field === "always" && always === "alsoThere"
    ? "“Always” applies to this project permanently, and only to your own requests. Requests from others are never remembered."
    : undefined;
};

const KINDS: Readonly<Record<Extract<About, { readonly _tag: "Kind" }>["kind"], string>> = {
  owner: "You",
  member: "Members",
  guest: "Guests",
  stranger: "People from outside",
  bot: "Bots",
};
/** `nameOf` knows those that have written to the bot. */
export const aboutName = (about: About, nameOf: (about: About) => string | undefined): string => {
  switch (about._tag) {
    case "Everywhere":
      return "Everywhere";
    case "Direct":
      return "Direct chats";
    case "Kind":
      return KINDS[about.kind];
    case "Place":
      return nameOf(about) ?? about.place;
    case "Person":
      return nameOf(about) ?? about.userId;
  }
};

/** The fields that make a difference for what a rule is about, in a service with groups or without. */
export const fieldsOf = (about: About, hasGroups: boolean): ReadonlyArray<keyof Fields> => {
  if (about._tag === "Kind" && about.kind === "owner") {
    return ["goesTo", "project", "approvals", "always", "writesFirst"];
  }
  // Bots are not heard at all yet, whatever a rule says, and only the owner is asked for leave.
  return about._tag === "Kind" || about._tag === "Person"
    ? ["may", "hears", "goesTo", "project"]
    : [
        ...(about._tag === "Place" && hasGroups ? (["listensTo"] as const) : []),
        ...(["hears", "goesTo", "project", "may", "approvals", "always"] as const),
        ...(about._tag === "Place" ? (["writesFirst", "reportsTo"] as const) : []),
      ];
};

export const usesProject = (about: About, says: Says) => about._tag !== "Place" || typeof says.goesTo !== "object";

/** In a line, what a rule says. */
export const saysInWords = (about: About, says: Says, names: Names): string =>
  [
    ...(says.listensTo === undefined ? [] : [VALUES.listensTo[says.listensTo]]),
    ...(says.may === undefined ? [] : [mayInWords(says.may, names)]),
    ...(says.hears === undefined ? [] : [hearsInWords(says.hears)]),
    ...(says.goesTo === undefined ? [] : [goesToInWords(says.goesTo, names)]),
    ...(says.project === undefined || !usesProject(about, says) ? [] : [projectOf(says.project, names)]),
    ...(says.approvals === undefined ? [] : [`Approvals: ${VALUES.approvals[says.approvals]}`]),
    ...(says.always === undefined ? [] : [`${FIELD_NAMES.always}: ${VALUES.always[says.always]}`]),
    ...(says.writesFirst === undefined || says.writesFirst === null
      ? []
      : [`${FIELD_NAMES.writesFirst}: ${writersInWords(says.writesFirst, names)}`]),
    ...(says.reportsTo === undefined || says.reportsTo === null
      ? []
      : [`${FIELD_NAMES.reportsTo}: ${names.project(says.reportsTo)}`]),
  ].join(" · ");
const projectOf = (id: Fields["project"], { project }: Names): string =>
  id === null ? "Same as the workspace" : project(id);

/** What holds in the end, in words. */
export const settledInWords = (settled: Settled, field: keyof Fields, names: Names): string => {
  switch (field) {
    case "listensTo":
      return VALUES.listensTo[settled.listensTo.value];
    case "project":
      return projectOf(settled.project.value, names);
    case "hears":
      return hearsInWords(settled.hears.value);
    case "goesTo":
      return goesToInWords(settled.goesTo.value, names);
    case "may":
      return [settled.may.value, ...(settled.may.and === undefined ? [] : [settled.may.and])]
        .map((may) => mayInWords(may, names))
        .join(", and no more than ");
    case "approvals":
      return VALUES.approvals[settled.approvals.value];
    case "always":
      return VALUES.always[settled.always.value];
    case "writesFirst":
      return writersInWords(settled.writesFirst.value, names);
    case "reportsTo":
      return settled.reportsTo.value === null ? NOWHERE : names.project(settled.reportsTo.value);
  }
};
