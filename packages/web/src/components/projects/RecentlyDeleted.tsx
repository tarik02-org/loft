import { useDeletedProjects, useRemoveForGood, useRestoreProjects } from "@loft/client/queries/projects";
import type { DeletedProject } from "@loft/domain/Project";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { useNow } from "@loft/ui/useNow";
import * as Plural from "@loft/utils/Plural";
import { FolderKanbanIcon } from "lucide-react";
import { useState } from "react";

const DAY = 24 * 60 * 60 * 1000;

/** Projects that were deleted and can still be restored. Nothing where there are none. */
export function RecentlyDeleted() {
  const deleted = useDeletedProjects();
  const now = useNow();
  const restore = useRestoreProjects();
  const [asked, setAsked] = useState<DeletedProject>();
  const remove = useRemoveForGood();
  return (
    <>
      {deleted.length > 0 && (
        <section id="recently-deleted" aria-label="Recently deleted" className="text-sm">
          <h2 className="flex gap-1.5 px-2 pt-3.5 pb-1 text-sm font-medium text-faint-foreground">
            Recently deleted
            <span className="font-normal tabular-nums">{deleted.length}</span>
          </h2>
          {deleted.map((one) => (
            <div
              key={one.id}
              className="flex items-center gap-2.5 rounded-(--control-radius) px-2 py-2 md:py-1.5 md:hover:bg-accent/60"
            >
              <span className="flex h-6 w-4.5 shrink-0 items-center justify-center text-icon-muted md:h-5">
                <FolderKanbanIcon aria-hidden className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate leading-6 max-md:text-base md:leading-5">{one.name}</span>
                <span className="block truncate text-faint-foreground max-md:text-sm md:text-xs">
                  {[
                    `${Plural.count(Math.max(1, Math.round((one.until - now) / DAY)), "day", "days")} left`,
                    ...(one.inside === 0 ? [] : [`${Plural.count(one.inside, "project", "projects")} inside`]),
                  ].join(" · ")}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="xs"
                  variant="outline"
                  disabled={restore.isPending && restore.variables.includes(one.id)}
                  aria-label={`Restore ${one.name}`}
                  onClick={() => {
                    restore.mutate([one.id], { failed: "Couldn't restore the project" });
                  }}
                >
                  Restore
                </Button>
                <Button
                  size="xs"
                  variant="destructive-outline"
                  aria-label={`Delete ${one.name} now`}
                  onClick={() => {
                    setAsked(one);
                  }}
                >
                  Delete now
                </Button>
              </span>
            </div>
          ))}
        </section>
      )}
      <DialogPresence>
        {asked === undefined ? undefined : (
          <ConfirmDialog
            title={`Delete “${asked.name}” for good?`}
            description="Its threads and files are deleted too. This can't be undone."
            action="Delete now"
            onConfirm={() => remove.mutateAsync(asked.id)}
            onClose={() => {
              setAsked(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
