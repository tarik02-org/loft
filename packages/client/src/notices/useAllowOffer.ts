import { describeAction, describeCredential } from "@loft/domain/accessWords";
import { showHidden } from "@loft/domain/hiddenText";
import type * as Project from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";

import type { Notice } from "#/notices/notice.ts";
import { usePluginActions } from "#/plugins/plugins.ts";
import { useProjects, useRequests } from "#/queries/lists.ts";
import { useAllowOffer as useOffered, useAnswerAllowOffer } from "#/queries/requests.ts";

/** Offers once to always allow in what it is inside of what people allow by hand again and again. */
export function useAllowOffer({ id }: Thread.Thread, { parentId }: Project.Project): Notice | undefined {
  const projects = useProjects();
  const requests = useRequests();
  const actions = usePluginActions();
  const offer = useOffered(id, parentId !== null);
  const answer = useAnswerAllowOffer();
  const parent = projects.find((one) => one.id === offer?.projectId);
  // It is about what was answered, and not about what is still asked.
  if (offer === undefined || parent === undefined || requests.some(({ threadId }) => threadId === id)) {
    return undefined;
  }
  const [thing] = offer.chain;
  const what = thing._tag === "Credential" ? `use ${describeCredential(thing)}` : describeAction(offer, actions);
  const say = (keep: boolean) => () => {
    answer.mutate({ projectId: parent.id, thing, keep }, { failed: "Couldn't save your answer" });
  };
  return {
    kind: "allow",
    id: "allow-offer",
    tone: "info",
    title: `Always let agents ${showHidden(what)} in ${parent.name}?`,
    detail: "You often allow it here.",
    role: "status",
    acts: [
      { label: "Yes", look: "first", isOff: answer.isPending, run: say(true) },
      { label: "No", look: "other", isOff: answer.isPending, run: say(false) },
    ],
  };
}
