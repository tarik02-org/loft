import type { Ask, Request } from "@loft/domain/Request";
import { isAwaited } from "@loft/domain/Request";
import type { Resolved } from "@loft/domain/Settings";
import type { Item, Thread, TurnState } from "@loft/domain/Thread";
import { activeSettings } from "@loft/domain/Thread";
import { fragmentId } from "@loft/domain/Reference";
import { isStillAtWork } from "@loft/domain/WaitsFor";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import type { PluginWant } from "@loft/plugin/server/Wants";
import * as Excerpt from "@loft/utils/Excerpt";
import * as UrlPath from "@loft/utils/UrlPath";

import type { ToTell } from "./NotificationStore.ts";

// What a person is told of a thread, by what is true of it now. Nothing here has a word of what was said in it, the
// name of a file or what is asked: all of that is only in the app.

const LONGEST_TITLE = 120;

/** What is known of a thread that is to be judged. */
export interface Standing {
  readonly now: number;
  readonly thread: Thread;
  /** The one whose agent started it, if one did. */
  readonly parent: Thread | undefined;
  readonly settings: Resolved;
  /** Of the thread itself. */
  readonly requests: ReadonlyArray<Request>;
  /** What will wake it by itself. */
  readonly waits: ReadonlyArray<WaitsFor>;
  /** What plugins want the person for there, since somebody has written last. */
  readonly wants: ReadonlyArray<PluginWant>;
  readonly lastTurn: TurnState | undefined;
  /** The last message of a person or a program there, or that events woke it. */
  readonly begun: Item | undefined;
  /** All of those in the last turn. */
  readonly heard: ReadonlyArray<Item>;
  /** Whether they are to hear of its end, whoever began it. */
  readonly isForPerson: boolean;
  readonly answer: Item | undefined;
}

const wantedBy = (ask: Ask): string => {
  switch (ask._tag) {
    case "Approval":
      return "Wants your approval";
    case "Credential":
      return "Needs a credential";
    case "Install":
      return ask.of._tag === "Build" ? "Wants to run its build of Loft" : "Wants to add a plugin";
    case "Change":
      return "Proposes a change to settings";
    case "Visit":
      return ask.unlock === undefined ? "Asks you to open a page" : `Asks you to unlock ${ask.unlock.title}`;
    case "Form":
    case "Questions":
      return "Has a question for you";
  }
};

/** An automation, a program or another agent wrote the message, or no message at all: nobody waits for the end. */
const isByPerson = ({ content }: Item): boolean =>
  content._tag === "User" && content.from === undefined && content.by === undefined;

/** Where the answer begins. */
const placeOf = (thread: Thread, answer: Item | undefined): string => {
  const text = answer?.content._tag === "Assistant" ? answer.content.text : "";
  const [first = ""] = text.split("\n", 1);
  if (answer === undefined || first.trim() === "") {
    return "";
  }
  const place = fragmentId({
    threadId: thread.id,
    position: answer.position,
    path: "/text",
    start: 0,
    end: first.length,
  });
  return UrlPath.make`?at=${UrlPath.segments(place.slice(thread.id.length + 1))}`;
};

const newsOf = ({ thread, requests, waits, wants, lastTurn, begun, heard, isForPerson, answer }: Standing) => {
  const open = requests.filter((request) => request.answer === null && isAwaited(request));
  const last = open.at(-1);
  if (last !== undefined) {
    const about = open.map(({ id }) => id).join(",");
    return { kind: "asks", about, body: wantedBy(last.ask), place: "" } as const;
  }
  const typed = (thread.leftCalls ?? []).filter(({ needsPerson }) => needsPerson === true);
  if (typed.length > 0) {
    const about = typed.map(({ callId }) => `typed:${callId}`).join(",");
    return { kind: "asks", about, body: "Waiting for your input", place: "" } as const;
  }
  const since = begun?.position ?? 0;
  if (thread.state === "failed") {
    // One that goes on by itself needs nobody.
    return !waits.some(({ _tag }) => _tag === "Limit")
      ? ({ kind: "failed", about: `failed:${since}`, body: "Failed", place: "" } as const)
      : undefined;
  }
  const want = wants.at(-1);
  if (want !== undefined) {
    return { kind: "asks", about: wants.map(({ id }) => `want:${id}`).join(","), body: want.says, place: "" } as const;
  }
  const isDone =
    thread.state === "idle" &&
    thread.parent === null &&
    !isStillAtWork(waits) &&
    lastTurn === "done" &&
    (isForPerson || heard.some(isByPerson));
  return isDone
    ? ({ kind: "done", about: `done:${since}`, body: "Finished", place: placeOf(thread, answer) } as const)
    : undefined;
};

/** What a person is to know of a thread now; nothing if there is nothing, or they do not want to. */
export function tellOf(standing: Standing): ToTell | undefined {
  const { thread, parent, settings, now } = standing;
  const isParentMuted = parent !== undefined && (parent.isQuiet || activeSettings(parent, now)?.settings.isQuiet);
  if (
    thread.closedAt !== null ||
    settings.isQuiet?.value === true ||
    (!settings.isQuiet?.source.enforced && (thread.isQuiet || isParentMuted))
  ) {
    return undefined;
  }
  const news = newsOf(standing);
  if (news === undefined || settings.notifications.get(news.kind)?.value === false) {
    return undefined;
  }
  const { kind, about, body, place } = news;
  const named =
    settings.notifications.get("names")?.value === false
      ? { title: "Loft", body: "Loft needs you" }
      : { title: Excerpt.start(Excerpt.line(thread.title), LONGEST_TITLE), body };
  return { kind, about, ...named, path: `/threads/${thread.id}${place}` };
}

type About = Pick<ToTell, "about">;
const partsOf = ({ about }: About): ReadonlyArray<string> => about.split(",");

/** Whether a person was told all of this already. Of several questions that were told together, one may be answered. */
export const isCovered = (told: About, news: About): boolean => {
  const known = partsOf(told);
  return partsOf(news).every((part) => known.includes(part));
};

/** Whether something of what was told still holds. */
export const sharesWith = (told: About, news: About): boolean => {
  const known = partsOf(told);
  return partsOf(news).some((part) => known.includes(part));
};
