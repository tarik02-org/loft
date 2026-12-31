import type { ZoneId } from "@loft/domain/Zone";

import { useOlderCalled } from "#/finding/olderCalled.ts";
import type { OlderOffered } from "#/message/suggestions.ts";
import { useProjects } from "#/queries/lists.ts";

interface OlderOptions {
  /** The words once somebody pauses. */
  readonly settled: string;
  readonly now: number;
  readonly zoneId: ZoneId;
}

/** Threads of the zone that nobody has looked at for long, for what is typed behind `@`. */
export function useOlderOffered(query: string, { settled, now, zoneId }: OlderOptions): OlderOffered | undefined {
  const { threads, isAsked } = useOlderCalled(query, settled, now);
  const near = new Map(useProjects().flatMap((one) => (one.zoneId === zoneId ? [[one.id, one.name] as const] : [])));
  const rows = threads.flatMap(({ id, title, projectId }) => {
    const name = near.get(projectId);
    return name === undefined ? [] : [{ kind: "thread" as const, id, label: title, hint: name === title ? "" : name }];
  });
  return isAsked || rows.length > 0 ? { rows, isComplete: !isAsked } : undefined;
}
