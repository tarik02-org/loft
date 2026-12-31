import { splitWords } from "@loft/client/projects/splitWords";
import { useProjects } from "@loft/client/queries/lists";
import { useMakeProject } from "@loft/client/queries/threads";
import type { SplitPreview } from "@loft/domain/SplitPreview";
import type * as Thread from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { Failed } from "@loft/ui/notes";
import { useNavigate } from "@tanstack/react-router";

export interface MakeProjectDialogProps {
  readonly thread: Thread.Thread;
  readonly preview: SplitPreview;
  readonly onClose: () => void;
}

/** Says what it means for a thread to become a project of its own, before that is done. */
export function MakeProjectDialog({ thread: { id, title, projectId }, preview, onClose }: MakeProjectDialogProps) {
  const { problem } = preview;
  const navigate = useNavigate();
  const make = useMakeProject(id);
  const from = useProjects().find((project) => project.id === projectId)?.name ?? "";
  const { what, points } = splitWords(preview, from);
  return (
    <ViewDialog
      title={`Give “${title}” its own files?`}
      closing="Cancel"
      actions={
        <Button
          isBusy={make.isPending}
          disabled={problem !== null}
          onClick={() => {
            make.mutate(undefined, {
              failed: SHOWN_HERE,
              onSuccess: () => {
                onClose();
                void navigate({ to: "/threads/$threadId", params: { threadId: id } });
              },
            });
          }}
        >
          Give it its own files
        </Button>
      }
      onClose={onClose}
    >
      <p>{what}</p>
      <ul className="grid list-disc gap-1.5 ps-5 text-muted-foreground">
        {points.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      <Failed error={problem === null ? make.error : { message: problem }} />
    </ViewDialog>
  );
}
