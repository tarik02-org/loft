import { useDeletedProjects, useRemoveForGood, useRestoreProjects } from "@loft/client/queries/projects";
import type { DeletedProject } from "@loft/domain/Project";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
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
        <SettingsSection id="recently-deleted" title="Recently deleted">
          {deleted.map((one) => (
            <SettingsRow
              key={one.id}
              id={null}
              icon={FolderKanbanIcon}
              title={one.name}
              description={[
                `${Plural.count(Math.max(1, Math.round((one.until - now) / DAY)), "day", "days")} left`,
                ...(one.inside === 0 ? [] : [`${Plural.count(one.inside, "project", "projects")} inside`]),
              ].join(" · ")}
              control={
                <>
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
                </>
              }
            />
          ))}
        </SettingsSection>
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
