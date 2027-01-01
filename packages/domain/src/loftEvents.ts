import { mentionHref, parseMentionHref } from "./Mention.ts";
import type { ProjectId } from "./Project.ts";
import { LOFT } from "./Subscription.ts";
import type { NewSubscription } from "./Subscription.ts";
import type { ThreadId } from "./Thread.ts";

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

export type SubscriptionTarget =
  | { readonly kind: "thread"; readonly id: string }
  | { readonly kind: "project"; readonly id: string };

/** The thread or project named by a Loft subscription's arguments, if any. */
export function subscriptionTarget({
  server,
  arguments: about,
}: Pick<NewSubscription, "server" | "arguments">): SubscriptionTarget | undefined {
  if (server !== LOFT) {
    return undefined;
  }
  const { thread, project } = about;
  if (thread !== undefined) {
    const id = idIn(thread);
    return id === undefined ? undefined : { kind: "thread", id };
  }
  if (project !== undefined) {
    const id = idIn(project);
    return id === undefined ? undefined : { kind: "project", id };
  }
  return undefined;
}

export interface KnownNames {
  readonly threads: ReadonlyMap<string, string>;
  readonly projects: ReadonlyMap<string, string>;
}

/** What wakes a thread: `Export API ends`, `A thread in Harbour fails`, or `tracker/issue.opened` of an MCP server. */
export function subscribedTo(
  { server, event, arguments: about }: Pick<NewSubscription, "server" | "event" | "arguments">,
  { threads, projects }: KnownNames,
): string {
  if (server !== LOFT) {
    return `${server}/${event}`;
  }
  const does = DOES[event] ?? event;
  const { thread, inside } = about;
  const target = subscriptionTarget({ server, arguments: about });
  if (thread !== undefined) {
    return `${(target?.kind === "thread" ? threads.get(target.id) : undefined) ?? "A thread"} ${does}`;
  }
  const name = target?.kind === "project" ? projects.get(target.id) : undefined;
  return `A thread in ${name ?? "this project"}${inside === true ? ", or inside it," : ""} ${does}`;
}

/** What has happened: `Export API ended`. `title` is what the event says of the thread. */
export const happenedIn = (event: string, title: string | undefined): string =>
  `${title ?? "A thread"} ${DID[event] ?? event}`;
