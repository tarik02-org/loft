import type { Request } from "@loft/domain/Request";
import type { Thread } from "@loft/domain/Thread";
import type { ThreadWaits, WaitsFor } from "@loft/domain/WaitsFor";

import { byPress, helpersOf, markOfThread, standingOf } from "#/projects/threadList.ts";
import type { Mark } from "#/projects/threadList.ts";

/** What another thread is to one: whose agent started it, what it was forked from, what its agent started, and its forks. */
export type Kinship = "parent" | "origin" | "subagent" | "fork";

export interface Relative {
  readonly thread: Thread;
  readonly kinship: Kinship;
  readonly mark: Mark | undefined;
  /** What it waits for by itself, while its agent rests. */
  readonly awaited: ReadonlyArray<WaitsFor>;
}

/** Whether it is a subagent that works now, or waits for the person: those are among what runs. */
export const isAtWork = ({ kinship, mark }: Relative): boolean =>
  kinship === "subagent" && (mark === "needsYou" || mark === "running");

/** The threads that one has to do with: where it is from, then its subagents, then its forks, each as `byPress` has them. */
export function lineageOf(
  thread: Pick<Thread, "id" | "parent" | "forkedFrom">,
  threads: ReadonlyArray<Thread>,
  requests: ReadonlyArray<Pick<Request, "threadId" | "answer" | "ask">>,
  waits: ReadonlyArray<ThreadWaits>,
): ReadonlyArray<Relative> {
  const standing = standingOf(
    threads,
    requests.filter(({ answer }) => answer === null),
    waits,
  );
  const relative = (kinship: Kinship, other: Thread): Relative => ({
    thread: other,
    kinship,
    mark: markOfThread(standing, other),
    awaited: standing.awaited[other.id] ?? [],
  });
  const all = (kinship: Kinship, isOne: (other: Thread) => boolean) =>
    threads
      .filter(isOne)
      .map((other) => ({ thread: other, press: markOfThread(standing, other) }))
      .toSorted(byPress)
      .map((one) => relative(kinship, one.thread));
  const { busy, atRest } = helpersOf(standing, thread);
  return [
    ...all("parent", ({ id }) => id === thread.parent?.threadId),
    ...all("origin", ({ id }) => id === thread.forkedFrom?.threadId),
    ...[...busy, ...atRest].map((helper) => relative("subagent", helper.thread)),
    ...all("fork", ({ forkedFrom }) => forkedFrom?.threadId === thread.id),
  ];
}
