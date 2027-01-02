import { callName } from "@loft/domain/callName";
import { inLine } from "@loft/domain/setOff";
import type * as Thread from "@loft/domain/Thread";
import type { WaitsFor } from "@loft/domain/WaitsFor";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";
import * as Plural from "@loft/utils/Plural";

import type { Head } from "../repositories/Repositories.ts";
import type { OpenCall } from "./openCalls.ts";

// How a thread stands, in a few lines for an agent that looks at it. Each look has them, so they are short.

const LONGEST_NAME = 80;
const LONGEST_SAID = 200;
/** Of calls, and of what it waits for. */
const MOST_NAMED = 3;

const words = (text: string, longest = LONGEST_NAME) => inLine(Excerpt.start(Excerpt.line(text), longest));
const lasting = (since: number, now: number) => {
  const time = Elapsed.since(since, now);
  return time === "now" ? "" : ` for ${time}`;
};
const listed = (names: ReadonlyArray<string>) =>
  [...names.slice(0, MOST_NAMED), ...(names.length > MOST_NAMED ? [`${names.length - MOST_NAMED} more`] : [])].join(
    ", ",
  );

/** `bash` for 8m: "Run the tests" */
function callWords({ call: { name, arguments: given }, since }: OpenCall, now: number): string {
  const called = callName(name, given);
  // Who is not told what a call was given has its name alone.
  const what = called === callName(name, {}) ? "" : `: ${words(called)}`;
  return `\`${name}\`${lasting(since, now)}${what}`;
}

export interface Doing {
  readonly state: Thread.ThreadState;
  /** Its last one; none before the first message. */
  readonly turn: Pick<Thread.Turn, "startedAt" | "endedAt"> | undefined;
  readonly calls: ReadonlyArray<OpenCall>;
  /** What the person is asked, and since when: in words, or without them where they are asked by a call. */
  readonly asked: { readonly question: string | undefined } | undefined;
  /** What wakes it by itself, while it rests, or what its model has to do before it goes on. */
  readonly waits: ReadonlyArray<WaitsFor>;
}

/** What it does now, and since when. */
export function doingLine({ state, turn, calls, asked, waits }: Doing, now: number): string | undefined {
  if (state === "running" && waits.some(({ _tag }) => _tag === "Turn")) {
    return "Waits for its turn: as many as may be are at work.";
  }
  const limit = state === "running" ? waits.find(({ _tag }) => _tag === "Limit") : undefined;
  if (limit !== undefined) {
    const at = limit.at === undefined ? "" : `, at ${Iso.minute(limit.at)} UTC`;
    return `Waits for ${words(limit.name)}${at}.`;
  }
  if (turn === undefined) {
    const isQueued = waits.some(({ _tag }) => _tag === "Turn");
    return isQueued
      ? "It has not begun: it waits for its turn, as its agent has as many at work as it may."
      : undefined;
  }
  const rested = turn.endedAt ?? turn.startedAt;
  const asks =
    asked === undefined
      ? ""
      : `, waits for the person${asked.question === undefined ? "" : ` to answer ${words(asked.question, LONGEST_SAID)}`}`;
  if (state === "running") {
    const inCalls = calls.length === 0 ? "" : `, in ${listed(calls.map((one) => callWords(one, now)))}`;
    return `At work${lasting(turn.startedAt, now)}${asks}${inCalls}.`;
  }
  const woken = waits.length === 0 ? "" : `, until woken by ${listed(waits.map(({ name }) => words(name)))}`;
  return `${state === "failed" ? "Failed, and at" : "At"} rest${lasting(rested, now)}${asks}${woken}.`;
}

export interface Workplace {
  readonly environment: string;
  readonly path: string | undefined;
  readonly head: Head | undefined;
}

/** Where it works, and how the checkout there stands. */
export function placeLine({ environment, path, head }: Workplace, now: number): string {
  const folder = path === undefined ? "" : ` in \`${Excerpt.line(path)}\``;
  if (head === undefined) {
    return `Works at ${inLine(environment)}${folder}.`;
  }
  const { branch, commit, uncommitted, at } = head;
  const age = Elapsed.since(at, now);
  return `${[
    `Works at ${inLine(environment)}${folder}`,
    branch === null ? "on no branch" : `branch ${words(branch)}`,
    commit === null
      ? "no commit yet"
      : `last commit ${commit.id} ${words(commit.subject)} ${Elapsed.ago(commit.at, now)}`,
    uncommitted === 0 ? "all committed" : `${Plural.count(uncommitted, "file")} not committed`,
  ].join(", ")}${age === "now" || age === "1m" ? "" : ` (as of ${age} ago)`}.`;
}

/** The first line of what its agent said last. */
export function saidLine(items: ReadonlyArray<Thread.Item>): string | undefined {
  const last = items.findLast(({ content }) => content._tag === "Assistant" && content.text.trim() !== "");
  const [first] = last?.content._tag === "Assistant" ? last.content.text.trim().split("\n") : [];
  return first === undefined ? undefined : `Said last: ${words(first, LONGEST_SAID)}`;
}
