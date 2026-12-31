import type * as Project from "@loft/domain/Project";
import type { KeptFor, MovePreview } from "@loft/domain/ProjectMove";
import { insideOf } from "@loft/domain/projectTree";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useState } from "react";

import { keptInWords, listed } from "#/projects/keptInWords.ts";
import { useProjects, useProjectsToPick } from "#/queries/lists.ts";
import { useMovePreviews, useMoveProjects } from "#/queries/projects.ts";

/**
 * Choosing what projects are to be inside of, of which none is inside of another, with what that would change.
 * With `wanted`, that is chosen at first.
 */
export function useMoving(moved: ReadonlyArray<Project.Project>, wanted?: Project.ProjectId | null) {
  const projects = useProjects();
  const ids = moved.map(({ id }) => id);
  const [first] = moved;
  /** Where all of them are already; nothing if they are in several places. */
  const parentId = moved.every((one) => one.parentId === first?.parentId) ? first?.parentId : undefined;
  const [to, setTo] = useState<{ readonly parentId: Project.ProjectId | null; readonly name?: string } | undefined>(
    wanted === undefined ? undefined : { parentId: wanted },
  );
  // A new one says nothing itself, so what changes is as it is right in what that is inside of.
  const target = to?.parentId;
  const move = useMoveProjects(ids);
  const previews = useMovePreviews(ids, target ?? null, target !== undefined);
  const known = useProjectsToPick();
  const inside = new Set([...ids, ...ids.flatMap((id) => insideOf(projects, id).map((one) => one.id))]);
  const refused = previews.find(({ data }) => (data?.problem ?? null) !== null)?.data?.problem ?? null;
  return {
    title: `Move ${moved.length === 1 ? `“${first?.name}”` : `${moved.length} rows`} into a project`,
    isAtTheTop: parentId === null,
    /** Those that they can go into, with a thread that they were dropped on. */
    offered: [...projects.filter((one) => one.id === wanted && !known.includes(one)), ...known].filter(
      (one) => one.id !== parentId && !inside.has(one.id),
    ),
    /** What is chosen. */
    target,
    /** That of a new one, which is made for them there. */
    name: to?.name,
    pick: (chosen: Project.ProjectId | null) => {
      setTo({ parentId: chosen });
    },
    call: (name: string) => {
      setTo({ parentId: target ?? null, name });
    },
    previews,
    isFetching: previews.some((one) => one.isFetching),
    problem:
      previews.find(({ error }) => error !== null)?.error ??
      move.error ??
      (refused === null ? null : { message: refused }),
    isKnown: previews.every(({ data }) => data?.problem === null),
    isMoving: move.isPending,
    move: (onMoved: () => void) => {
      if (to !== undefined) {
        move.mutate(to, { failed: SHOWN_HERE, onSuccess: onMoved });
      }
    },
  };
}

/** What was kept for it in the zone that it leaves, in words. */
export const staysBehind = (kept: ReadonlyArray<KeptFor>): string => {
  const parts = keptInWords(kept);
  return parts.length === 0 ? "" : ` Left behind: ${listed(parts)}.`;
};

export const changesNothing = ({ comes, goes, kept, credentials, zone }: MovePreview): boolean =>
  comes.length +
    goes.length +
    credentials.comes.length +
    credentials.goes.length +
    kept.comes.length +
    kept.goes.length ===
    0 && zone.from === zone.to;
