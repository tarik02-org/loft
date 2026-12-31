import type * as Project from "@loft/domain/Project";
import { createContext, useContext } from "react";
import type { ComponentType } from "react";

import { useProjects } from "@loft/client/queries/lists";
import type { Arrangement } from "#/dock/Arrangement.ts";

export const ProjectContext = createContext<Project.Project | undefined>(undefined);

/** The one of the dock, with the environments of all its threads: its files and changes are the same for all. */
export function useProject(): Project.Project {
  const project = useContext(ProjectContext);
  if (project === undefined) {
    throw new Error("Tabs are shown only in a dock");
  }
  return project;
}

/** The same without what only some of its threads have, for what is about one thread. */
export function useProjectAlone(): Project.Project {
  const project = useProject();
  return useProjects().find(({ id }) => id === project.id) ?? project;
}

export const DockContext = createContext<Arrangement | undefined>(undefined);

export interface OfDock {
  readonly dock: Arrangement;
}

/** Dockview draws each part of the dock, and knows nothing of what is remembered of it. */
export const inDock = <Props extends object>(Part: ComponentType<Props & OfDock>) =>
  function InThisDock(props: Props) {
    const dock = useContext(DockContext);
    return dock === undefined ? null : <Part {...props} dock={dock} />;
  };
