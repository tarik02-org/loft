import type { Thread } from "@loft/domain/Thread";
import { waitsAmong } from "@loft/domain/WaitsFor";
import type { ThreadWaits, WaitsFor } from "@loft/domain/WaitsFor";

/** What the server says that these wait for, by what stands in them, with more of its own for some. */
export function waitsOf(
  threads: ReadonlyArray<Thread>,
  more: Readonly<Record<string, ReadonlyArray<WaitsFor>>> = {},
): ReadonlyArray<ThreadWaits> {
  const all = waitsAmong(
    threads.map(({ id, state, leftCalls = [], resumesAt, pendingFailover }) => ({
      id,
      isWorking: state === "running",
      own: [
        ...leftCalls.map((call): WaitsFor => ({ _tag: "Call", ...call, name: call.tool, since: 0 })),
        ...(resumesAt === undefined
          ? []
          : [{ _tag: "Limit", name: "Reset of the usage limit", since: 0, at: resumesAt } as const]),
        ...(pendingFailover?.phase === "waiting"
          ? [{ _tag: "Limit", name: "a model", model: pendingFailover.model, since: 0 } as const]
          : []),
        ...(more[id] ?? []),
      ],
      owed: threads
        .filter(({ parent }) => parent?.threadId === id)
        .map((child) => ({ _tag: "Subagent", name: child.title, since: 0, threadId: child.id })),
    })),
  );
  return [...all].flatMap(([threadId, waits]) => (waits.length === 0 ? [] : [{ threadId, waits }]));
}
