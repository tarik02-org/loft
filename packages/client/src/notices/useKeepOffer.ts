import { kindOf, MCP, nameOf } from "@loft/domain/Equipment";
import type * as Project from "@loft/domain/Project";

import { calledServer } from "#/connection/serverTitles.ts";
import type { Notice } from "#/notices/notice.ts";
import { useAnswerOffer, useOffer } from "#/queries/equipment.ts";
import { useProjects } from "#/queries/lists.ts";

/** Offers once to have something On in what it is inside of that people bring in by hand again and again. */
export function useKeepOffer({ id, parentId }: Pick<Project.Project, "id" | "parentId">): Notice | undefined {
  const projects = useProjects();
  const ref = useOffer(id, parentId !== null);
  const answer = useAnswerOffer();
  const parent = projects.find((one) => one.id === parentId);
  if (ref === null || parent === undefined) {
    return undefined;
  }
  const say = (keep: boolean) => () => {
    answer.mutate({ projectId: parent.id, ref, keep }, { failed: "Couldn't save your answer" });
  };
  return {
    kind: "offer",
    id: "offer",
    tone: "info",
    title: `Always turn on ${kindOf(ref) === MCP ? calledServer(nameOf(ref)) : ref} in ${parent.name}?`,
    detail: "You often add it here.",
    role: "status",
    acts: [
      { label: "Yes", look: "first", isOff: answer.isPending, run: say(true) },
      { label: "No", look: "other", isOff: answer.isPending, run: say(false) },
    ],
  };
}
