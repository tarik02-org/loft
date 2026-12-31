import { scopeKey } from "../Memory.ts";
import type { MemoryLine, MemoryScope } from "../Memory.ts";
import type { PlaceDream } from "./DreamStore.ts";

/** Fewer have nothing to be merged with, and are not worth an agent. */
const FEWEST = 3;

type Line = Pick<MemoryLine, "scope" | "changedAt" | "threadId">;

/** The places where Dream has something to do: that have some memories, and where one has changed since it was there last. */
export function changedPlaces(
  memories: ReadonlyArray<Line>,
  dreams: ReadonlyArray<Pick<PlaceDream, "place" | "state" | "threadId" | "beganAt">>,
): ReadonlyArray<MemoryScope> {
  const known = new Map(dreams.map((one) => [one.place, one]));
  return [...Map.groupBy(memories, ({ scope }) => scopeKey(scope))].flatMap(([place, lines]) => {
    const { state, threadId = null, beganAt = null } = known.get(place) ?? {};
    const isUnderway = state === "Waiting" || state === "Working";
    const hasChanged = lines.some(
      // What it has changed itself is nothing new.
      (line) => line.changedAt > (beganAt ?? 0) && (threadId === null || line.threadId !== threadId),
    );
    const [first] = lines;
    return first !== undefined && lines.length >= FEWEST && hasChanged && !isUnderway ? [first.scope] : [];
  });
}
