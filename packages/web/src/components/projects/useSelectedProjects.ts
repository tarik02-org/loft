import type { Branch } from "@loft/client/projects/threadList";

import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { useDelete } from "#/components/projects/useDelete.ts";

export function useSelectedProjects(
  outermost: ReadonlyArray<Branch>,
  settle: (branches: ReadonlyArray<Branch>, settled: boolean) => void,
  onDone: () => void,
) {
  const ask = useAsk();
  const remove = useDelete();
  const projects = outermost.map(({ project }) => project);

  return {
    projects,
    move: () => ask({ kind: "move", projects, onDone }),
    remove: () => remove(projects, onDone),
    settle: (branches: ReadonlyArray<Branch>, settled: boolean) => {
      settle(branches, settled);
      onDone();
    },
  };
}
