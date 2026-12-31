import { ENV, refOf } from "@loft/domain/Equipment";
import type { InstanceRef } from "@loft/domain/Equipment";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { Instance } from "@loft/domain/Instance";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";

import { equippedAs } from "#/equipment/equipment.ts";
import { useBringIn, useSendAway, useShareEquipment } from "#/queries/equipment.ts";
import { useEnvironments } from "#/queries/lists.ts";
import { useEquip } from "#/queries/projects.ts";

const NOT_EQUIPPED = "Couldn't change the environments";
const NOT_BROUGHT_IN = "Couldn't add the equipment";
const NOT_SENT_AWAY = "Couldn't remove the equipment";
const NOT_SHARED = "Couldn't add the equipment to the project";

/** What a person changes of a project's equipment before there is a thread. What goes wrong is told by itself. */
export function useProjectEquipping(project: Project.Project) {
  const equip = useEquip(project);
  const bringIn = useBringIn({ projectId: project.id });
  const sendAway = useSendAway({ projectId: project.id });
  return {
    isBusy: equip.isPending || bringIn.isPending || sendAway.isPending,
    equip: (wanted: Project.NewPlace) => {
      equip.mutate(wanted, { failed: NOT_EQUIPPED });
    },
    /** Brings something in, or sends it away. */
    say: ({ ref }: Instance, isHere: boolean) => {
      if (isHere) {
        bringIn.mutate(ref, { failed: NOT_BROUGHT_IN });
      } else {
        sendAway.mutate(ref, { failed: NOT_SENT_AWAY });
      }
    },
  };
}

/** What a person can do for the whole project beside a thread of it. */
export interface ForProject {
  /** What only the thread has, for all others too. */
  readonly share: (ref: InstanceRef) => void;
  readonly say: (ref: InstanceRef, isHere: boolean) => void;
}

/**
 * What a person changes beside the message field of a thread: for that alone, or on purpose for the project. The page shows
 * the `troubles`. `shown` is the project as the thread has it.
 */
export function useThreadEquipping({ id: threadId }: Pick<Thread.Thread, "id">, shown: Project.Project) {
  const environments = useEnvironments();
  const seat = { projectId: shown.id, threadId };
  const [own, all] = [
    { bringIn: useBringIn(seat), sendAway: useSendAway(seat) },
    { bringIn: useBringIn({ projectId: shown.id }), sendAway: useSendAway({ projectId: shown.id }) },
  ];
  const share = useShareEquipment(seat);
  const say = ({ bringIn, sendAway }: typeof own, ref: InstanceRef, isHere: boolean) => {
    (isHere ? bringIn : sendAway).mutate(ref, { failed: SHOWN_HERE });
  };
  const sayOf = (ids: ReadonlyArray<EnvironmentId>, isHere: boolean) => {
    for (const { name } of environments.filter(({ id }) => ids.includes(id))) {
      say(own, refOf(ENV, name), isHere);
    }
  };
  const changes = [own.bringIn, own.sendAway, all.bringIn, all.sendAway, share];
  const forProject: ForProject = {
    share: (ref) => {
      share.mutate(ref, { failed: SHOWN_HERE });
    },
    say: (ref, isHere) => {
      say(all, ref, isHere);
    },
  };
  return {
    isBusy: changes.some(({ isPending }) => isPending),
    equip: ({ environmentIds }: Project.NewPlace) => {
      const { attach, detach } = equippedAs(shown.environmentIds, environmentIds);
      sayOf(attach, true);
      sayOf(detach, false);
    },
    say: ({ ref }: Instance, isHere: boolean) => {
      say(own, ref, isHere);
    },
    forProject,
    troubles: [
      { title: NOT_BROUGHT_IN, ...own.bringIn },
      { title: NOT_SENT_AWAY, ...own.sendAway },
      { title: NOT_BROUGHT_IN, ...all.bringIn },
      { title: NOT_SENT_AWAY, ...all.sendAway },
      { title: NOT_SHARED, ...share },
    ],
  };
}
