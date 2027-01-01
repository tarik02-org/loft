import type { EnvironmentId } from "@loft/domain/Environment";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { useDraft } from "@loft/plugin/client/view";
import { useState } from "react";

import type { StartPlace } from "#/choosing/environmentChoice.ts";
import { MESSAGE } from "#/drafts/threadDrafts.ts";
import { useThreadDraft } from "#/drafts/useThreadDrafts.ts";
import { environmentsAtFirst, saidFor } from "#/equipment/equipment.ts";
import type { Written } from "#/equipment/equipment.ts";
import { newFolders } from "#/folders/mainFolders.ts";
import { StartDraft, startOf } from "#/message/drafts.ts";
import { nameFrom } from "#/projects/branchFacts.ts";
import { useEquipmentLists } from "#/queries/together.ts";
import { settingsFor } from "#/settings/settingsFor.ts";
import type { Instance } from "@loft/domain/Instance";
import { isIn } from "@loft/domain/Zones";

const NOTHING_GONE: ReadonlyArray<string> = [];

interface NewPlaceOptions {
  /** Of the draft. */
  readonly id: string;
  /** What the thread is begun inside of, before there is anything in the draft. */
  readonly parentId: Project.ProjectId | undefined;
  /** The zone of what is new, where nothing says another. */
  readonly forNew: ZoneId;
}

/** Where a new thread is to be, with a project of its own: chosen beside its first message, and kept with that. */
export function useNewPlace({ id, parentId, forNew }: NewPlaceOptions) {
  const lists = useEquipmentLists();
  const begun = useThreadDraft(id);
  const [start, keep] = useDraft(startOf(MESSAGE), StartDraft);
  const atFirst = (begun === undefined ? parentId : begun.at) ?? null;
  const wanted = start?.equipment ? start.equipment.parentId : atFirst;
  const parent = lists.projects.find((project) => project.id === wanted);
  const chosen = parent?.id ?? null;
  const said = start?.equipment?.zoneId;
  const zoneId = parent?.zoneId ?? lists.zones.find((zone) => zone.id === said)?.id ?? forNew;
  /** What has just been left behind in another zone, by name. */
  const [left, setLeft] = useState(NOTHING_GONE);
  const isThere = (zone: ZoneId) => (environmentId: EnvironmentId) =>
    lists.environments.some((one) => one.id === environmentId && isIn(one.zones, zone));
  const usualIn = (zone: ZoneId, inside: Project.ProjectId | null) =>
    environmentsAtFirst(lists, zone, settingsFor(lists, { parentId: inside, zoneId: zone }));
  const kept = start?.equipment?.environmentIds ?? usualIn(zoneId, chosen);
  const environmentIds = kept.filter(isThere(zoneId));
  const missing = kept.length - environmentIds.length;
  const equipment: Project.NewPlace = { parentId: chosen, environmentIds, zoneId };
  const name = start?.name;
  const words = saidFor(lists, zoneId, start?.words ?? [], settingsFor(lists, equipment).projectIds);
  const folders = (start?.folders ?? []).filter(({ environmentId }) => environmentIds.includes(environmentId));
  const now: StartDraft = {
    choice: start?.choice ?? null,
    equipment,
    folders,
    words,
    ...(name === undefined ? {} : { name }),
    ...(start?.level === undefined ? {} : { level: start.level }),
  };
  const trimmed = nameFrom(name ?? "");
  const place: Thread.StartThread["place"] = {
    ...equipment,
    ...(trimmed === null ? {} : { name: trimmed }),
    equipment: words,
    ...(folders.length === 0 ? {} : { folders }),
  };
  const at: Written = {
    ...equipment,
    zoneId,
    equipment: words.map(({ ref, isHere }) => ({ ref, isHere, by: "person" })),
  };
  return {
    /** What was chosen for it and is not there any more. */
    gone: [
      ...left,
      ...(wanted === chosen ? [] : ["project"]),
      ...(missing === 0 ? [] : [missing === 1 ? "environment" : `${missing} environments`]),
    ],
    place,
    at,
    name,
    isNewProject: begun?.isNewProject,
    setName: (next: string) => {
      const { name: _before, ...rest } = now;
      keep(next === "" ? rest : { ...rest, name: next });
    },
    folders: newFolders(folders, (next) => {
      keep({ ...now, folders: next });
    }),
    equip: ({ name: called, zoneId: to, ...next }: StartPlace & { readonly zoneId: ZoneId }) => {
      const { name: _before, ...rest } = now;
      const inside = lists.projects.find((one) => one.id === next.parentId);
      const stayingIn = inside?.zoneId === to ? inside.id : null;
      const stays = next.environmentIds.filter(isThere(to));
      const wordsThere = saidFor(lists, to, words, settingsFor(lists, { parentId: stayingIn, zoneId: to }).projectIds);
      setLeft([
        ...(inside === undefined || inside.id === stayingIn ? [] : [inside.name]),
        ...lists.environments
          .filter((one) => next.environmentIds.includes(one.id) && !stays.includes(one.id))
          .map(({ name: environment }) => environment),
        ...words.filter((word) => word.isHere && !wordsThere.includes(word)).map(({ ref }) => ref),
      ]);
      keep({
        ...rest,
        equipment: {
          parentId: stayingIn,
          environmentIds: to === zoneId ? stays : [...new Set([...stays, ...usualIn(to, stayingIn)])],
          zoneId: to,
        },
        words: wordsThere,
        ...(called === undefined ? {} : { name: called }),
      });
    },
    /** Brings something in, or sends it away. */
    say: ({ ref }: Pick<Instance, "ref">, isHere: boolean) => {
      keep({ ...now, words: [...words.filter((word) => word.ref !== ref), { ref, isHere }] });
    },
  };
}
