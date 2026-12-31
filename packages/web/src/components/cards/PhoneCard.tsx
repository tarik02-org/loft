import type { Project } from "@loft/domain/Project";
import type { Thread } from "@loft/domain/Thread";
import type { ReactNode } from "react";

import { ProjectCard } from "#/components/cards/ProjectCard.tsx";
import { ThreadCard } from "#/components/cards/ThreadCard.tsx";

/** For a finger that stays on something: the same card, above the menu, which has the rest of what can be done. */
const above = (card: ReactNode) => (
  <div className="mx-3 mb-3 rounded-(--control-radius) border border-edge">{card}</div>
);

export const cardOfThread = (thread: Thread) => (onDone: () => void) =>
  above(<ThreadCard thread={thread} isTitled={false} onDone={onDone} />);
export const cardOfProject = (project: Project) => (onDone: () => void) =>
  above(<ProjectCard project={project} isTitled={false} onDone={onDone} />);
