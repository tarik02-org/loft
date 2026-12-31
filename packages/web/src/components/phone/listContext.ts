import type { Branch } from "@loft/client/projects/threadList";
import type { Project, ProjectId } from "@loft/domain/Project";
import type { Thread, ThreadId } from "@loft/domain/Thread";
import { createContext, useContext } from "react";

/** What the rows of the list have in common. It outlives them: one that is settled goes to another place. */
interface PhoneList {
  /** While somebody chooses several, those; nothing at other times. */
  readonly chosen: ReadonlySet<ProjectId | ThreadId> | undefined;
  /** Chooses one with all that goes on inside of it, or leaves them. The first one begins it. */
  readonly choose: (id: ProjectId) => void;
  /** The same for a single thread of a project with several. */
  readonly chooseThread: (thread: Thread) => void;
  /** Projects, and single threads of others. */
  readonly settle: (branches: ReadonlyArray<Branch>, settled: boolean, threads?: ReadonlyArray<Thread>) => void;
  /** Asks until when these are to be out of the way. */
  readonly snooze: (projects: ReadonlyArray<Project>) => void;
}

export const ListContext = createContext<PhoneList | undefined>(undefined);

export function usePhoneList(): PhoneList {
  const list = useContext(ListContext);
  if (list === undefined) {
    throw new Error("Rows for a finger are on the page of all threads only");
  }
  return list;
}
