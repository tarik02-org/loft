import type { FileAddress } from "@loft/domain/FilePlace";
import { addedAt } from "@loft/plugin/host/contributed";
import { Entries } from "@loft/plugin/web/Entries";
import type { MenuEntry } from "@loft/ui/ContextMenu";

import { press, useRunOf } from "#/components/plugins/pressed.ts";
import { useAsk } from "#/components/projects/ProjectDialogs.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

/** What plugins can do with a file. */
export function useFileEntries(): (file: FileAddress) => ReadonlyArray<MenuEntry> {
  const { contributed } = usePlugins();
  const runOf = useRunOf();
  const ask = useAsk();
  return (file) =>
    addedAt(contributed, Entries, "file").flatMap(({ plugin, thing }) =>
      thing.isFor?.(file) === false
        ? []
        : [
            {
              label: thing.label,
              icon: thing.icon,
              onSelect: () => {
                press(thing, {
                  name: "file",
                  about: file,
                  start: (run) => {
                    runOf(run, thing);
                  },
                  show: (draw) => {
                    ask({ kind: "ofPlugin", plugin, draw });
                  },
                });
              },
            },
          ],
    );
}
