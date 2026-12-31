import type { PluginId } from "@loft/domain/Plugin";
import type { Provider } from "@loft/domain/Provider";
import { addedAt } from "@loft/plugin/host/contributed";
import { Entries } from "@loft/plugin/web/Entries";
import type { MenuAction } from "@loft/ui/ContextMenu";
import { DialogPresence } from "@loft/ui/dialogs";
import { useState } from "react";

import { OfPlugin } from "#/components/plugins/PluginBoundary.tsx";
import { press, useRunOf } from "#/components/plugins/pressed.ts";
import type { DrawDialog } from "#/components/plugins/pressed.ts";
import { usePlugins } from "#/plugins/plugins.ts";

/** What plugins can do with a provider, and the dialog that one of them has open. */
export function useProviderEntries() {
  const { contributed } = usePlugins();
  const runOf = useRunOf();
  const [shown, setShown] = useState<{ readonly plugin: PluginId; readonly draw: DrawDialog }>();
  const entriesOf = (provider: Provider): ReadonlyArray<MenuAction> =>
    addedAt(contributed, Entries, "provider").flatMap(({ plugin, thing }) =>
      thing.isFor?.(provider) === false
        ? []
        : [
            {
              label: thing.label,
              icon: thing.icon,
              onSelect: () => {
                press(thing, {
                  name: "provider",
                  about: provider,
                  start: (run) => {
                    runOf(run, thing);
                  },
                  show: (draw) => {
                    setShown({ plugin, draw });
                  },
                });
              },
            },
          ],
    );
  const dialog = (
    <DialogPresence>
      {shown === undefined ? undefined : (
        <OfPlugin plugin={shown.plugin}>
          {shown.draw(() => {
            setShown(undefined);
          })}
        </OfPlugin>
      )}
    </DialogPresence>
  );
  return { entriesOf, dialog };
}
