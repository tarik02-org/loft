import type { InstanceRef } from "@loft/domain/Equipment";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";
import { projectRow } from "#/queries/rows.ts";

/** For one thread with its subagents, or without one for all of a project. */
interface Seat {
  readonly projectId: Project.ProjectId;
  readonly threadId?: Thread.ThreadId;
}
const readsOf = ({ projectId }: Pick<Seat, "projectId">) => [projectRow(projectId), KEYS.threads, KEYS.equipment];

export const useBringIn = (seat: Seat) =>
  useChange((ref: InstanceRef) => loft["equipment.bring"]({ ...seat, ref }), { reads: readsOf(seat) });

export const useBringInAnywhere = () =>
  useChange(
    (wanted: { readonly projectId: Project.ProjectId; readonly ref: InstanceRef }) => loft["equipment.bring"](wanted),
    { reads: [KEYS.projects, KEYS.equipment] },
  );

export const useSendAway = (seat: Seat) =>
  useChange((ref: InstanceRef) => loft["equipment.sendAway"]({ ...seat, ref }), { reads: readsOf(seat) });

/** Has the whole project have what one of its threads has. */
export const useShareEquipment = (seat: Required<Seat>) =>
  useChange((ref: InstanceRef) => loft["equipment.share"]({ ...seat, ref }), { reads: readsOf(seat) });

export const useRenameEquipment = () =>
  useChange((change: { readonly ref: InstanceRef; readonly name: string }) => loft["equipment.rename"](change), {
    reads: [KEYS.equipment],
  });

/** What people often bring in by hand in it and beside it; read again with projects. */
export const useOffer = (projectId: Project.ProjectId, hasParent: boolean): InstanceRef | null =>
  useQuery({
    ...toldBy([...KEYS.projects, projectId, "offer"]),
    queryFn: () => ask(loft["equipment.offer"]({ projectId })),
    enabled: hasParent,
  }).data ?? null;

export const useAnswerOffer = () =>
  useChange(
    (answer: { readonly projectId: Project.ProjectId; readonly ref: InstanceRef; readonly keep: boolean }) =>
      loft["equipment.answerOffer"](answer),
    { reads: [KEYS.projects] },
  );
