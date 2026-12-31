import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import type { Environment } from "@loft/domain/Environment";
import type { PluginId } from "@loft/domain/Plugin";
import { Entries } from "@loft/plugin/web/Entries";
import type { EnvironmentPlace } from "@loft/plugin/web/Entries";
import type { MenuAction } from "@loft/ui/ContextMenu";
import { DialogPresence } from "@loft/ui/dialogs";
import { useMemo, useState, useSyncExternalStore } from "react";

import { folderToBegin } from "@loft/client/queries/environments";
import { addedAt } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { press, useRunOf } from "#/components/plugins/pressed.ts";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";
import type { DrawDialog } from "#/components/plugins/pressed.ts";
import { usePlugins } from "#/plugins/plugins.ts";

interface Asked {
  readonly plugin: PluginId;
  readonly draw: DrawDialog;
}

/** What was added for places, in a new list each time that one of it has something else to say. */
function placesOf(contributed: ReadonlyArray<Contributed>) {
  const added = addedAt(contributed, Entries, "place");
  let now = added;
  return {
    get: () => now,
    subscribe: (changed: () => void) => {
      const leaves = added.map(({ thing }) =>
        thing.onChange?.(() => {
          now = [...added];
          changed();
        }),
      );
      return () => {
        for (const leave of leaves) {
          leave?.();
        }
      };
    },
  };
}

/** What plugins do with a place in an environment, and the dialog that one of them has opened for it. */
export function usePlaces() {
  const { contributed } = usePlugins();
  const runOf = useRunOf();
  const start = useStart();
  const { get, subscribe } = useMemo(() => placesOf(contributed), [contributed]);
  const added = useSyncExternalStore(subscribe, get);
  const [asked, setAsked] = useState<Asked>();
  const onClose = () => {
    setAsked(undefined);
  };
  const entriesOf = (place: EnvironmentPlace): ReadonlyArray<MenuAction> =>
    place.environment.isTurnedOff === true
      ? []
      : added.flatMap(({ plugin, thing }) =>
          thing.entriesOf(place).map((entry) => ({
            label: entry.label,
            icon: entry.icon,
            onSelect: () => {
              const go = (path: string | undefined) => {
                press(entry, {
                  name: "place",
                  about: { ...place, path },
                  start: (run) => {
                    runOf(run, thing);
                  },
                  show: (draw) => {
                    setAsked({ plugin, draw });
                  },
                });
              };
              if (place.path === undefined) {
                start(Effect.map(folderToBegin(place.environment), go));
              } else {
                go(place.path);
              }
            },
          })),
        );
  const dialog = (
    <DialogPresence>
      {asked === undefined ? undefined : (
        <PluginDialog plugin={asked.plugin} onClose={onClose}>
          {asked.draw(onClose)}
        </PluginDialog>
      )}
    </DialogPresence>
  );
  return { entriesOf, dialog };
}

/** For a menu of an environment that may be gone by now. */
export const placeIn = (
  environments: ReadonlyArray<Environment>,
  id: Environment["id"] | undefined,
  path: string,
  line?: number,
): EnvironmentPlace | undefined => {
  const environment = environments.find((one) => one.id === id);
  return environment === undefined ? undefined : { environment, path, ...(line === undefined ? {} : { line }) };
};
