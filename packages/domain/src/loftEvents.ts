import { mentionHref, parseMentionHref } from "./Mention.ts";
import type { Project, ProjectId } from "./Project.ts";
import { LOFT } from "./Subscription.ts";
import type { NewSubscription } from "./Subscription.ts";
import type { Thread, ThreadId } from "./Thread.ts";

// What Loft tells of its own threads, in words for people. Agents have it as they have the events of MCP servers.

/** What a thread does, by the event. */
const DOES: Readonly<Record<string, string>> = {
  "thread.ended": "ends",
  "thread.failed": "fails",
  "thread.asks": "has a question",
};
const DID: Readonly<Record<string, string>> = {
  "thread.ended": "ended",
  "thread.failed": "failed",
  "thread.asks": "has a question",
};

/** `Ends`, to choose it by; the event itself, if this app does not know it. */
export const eventInWords = (event: string): string => {
  const does = DOES[event] ?? event;
  return `${does.slice(0, 1).toUpperCase()}${does.slice(1)}`;
};

/** Where something is to happen. */
export type Where =
  | { readonly kind: "thread"; readonly id: ThreadId }
  | { readonly kind: "project"; readonly id: ProjectId; readonly isInsideToo: boolean };

export const argumentsOf = (where: Where): NewSubscription["arguments"] => {
  const link = mentionHref({ kind: where.kind, id: where.id });
  return where.kind === "thread" ? { thread: link } : { project: link, ...(where.isInsideToo ? { inside: true } : {}) };
};

const idIn = (link: unknown): string | undefined => {
  const target = typeof link === "string" ? parseMentionHref(link) : undefined;
  return target?.plugin === undefined ? target?.id : undefined;
};

interface Known {
  readonly threads: ReadonlyArray<Pick<Thread, "id" | "title">>;
  readonly projects: ReadonlyArray<Pick<Project, "id" | "name">>;
}

/** What wakes a thread: `Export API ends`, `A thread in Harbour fails`, or `tracker/issue.opened` of an MCP server. */
export function subscribedTo(
  { server, event, arguments: about }: Pick<NewSubscription, "server" | "event" | "arguments">,
  { threads, projects }: Known,
): string {
  if (server !== LOFT) {
    return `${server}/${event}`;
  }
  const does = DOES[event] ?? event;
  const { thread, project, inside } = about;
  if (thread !== undefined) {
    return `${threads.find(({ id }) => id === idIn(thread))?.title ?? "A thread"} ${does}`;
  }
  const name = project === undefined ? undefined : projects.find(({ id }) => id === idIn(project))?.name;
  return `A thread in ${name ?? "this project"}${inside === true ? ", or inside it," : ""} ${does}`;
}

/** What has happened: `Export API ended`. `title` is what the event says of the thread. */
export const happenedIn = (event: string, title: string | undefined): string =>
  `${title ?? "A thread"} ${DID[event] ?? event}`;
