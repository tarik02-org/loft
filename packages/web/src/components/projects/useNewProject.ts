import type { ProjectId } from "@loft/domain/Project";
import { useNavigate } from "@tanstack/react-router";

/** A project of its own, not another thread sharing this one's files. */
export function useNewProject() {
  const navigate = useNavigate();
  return (project?: ProjectId) => {
    // The composer leaves the focus with a field still being edited, even in settings on their way out.
    if (document.activeElement instanceof HTMLInputElement) {
      document.activeElement.blur();
    }
    void navigate({ to: "/", search: { newProject: true, project } });
  };
}
