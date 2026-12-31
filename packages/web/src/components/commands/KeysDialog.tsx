import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { Keys } from "@loft/ui/kbd";

import { useShortcuts } from "@loft/client/commands/context";
import { groupsOf } from "@loft/client/commands/groups";
import { shownKeys } from "@loft/client/commands/keys";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";

/** All keys there are, to look at. */
export function KeysDialog({ onClose }: { readonly onClose: () => void }) {
  const { commands, changed, platform, kept, partsOf } = useShortcuts();
  const openSettings = useOpenSettings();
  const rows = (command: (typeof commands)[number]) => shownKeys(command, changed, kept, platform);
  return (
    <ViewDialog
      width="sm:max-w-3xl"
      title="Keyboard shortcuts"
      className="block sm:columns-2 sm:gap-10"
      actions={
        <Button
          variant="outline"
          onClick={() => {
            onClose();
            openSettings("shortcuts");
          }}
        >
          Change them…
        </Button>
      }
      onClose={onClose}
    >
      {groupsOf(commands.filter((command) => rows(command).length > 0)).map((group) => (
        <section key={group.title} aria-label={group.title} className="mb-5">
          <h3 className="mb-1 break-after-avoid text-xs font-medium text-muted-foreground">{group.title}</h3>
          <dl>
            {group.commands.map((command) => (
              <div
                key={command.id}
                className="flex min-h-7 break-inside-avoid items-center justify-between gap-3 py-0.5"
              >
                <dt className="min-w-0">{command.title}</dt>
                <dd className="flex max-w-60 shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
                  {rows(command).map((key) => (
                    <Keys key={key} keys={partsOf(key)} />
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </ViewDialog>
  );
}
