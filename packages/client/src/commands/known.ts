import { usePreference } from "@loft/plugin/client/view";
import type { Command } from "@loft/plugin/client/Command";
import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import * as Record from "effect/Record";

import { APP_COMMANDS } from "#/commands/catalog.ts";
import type { Shortcuts } from "#/commands/context.ts";
import { groupsOf } from "#/commands/groups.ts";
import { bindingsOf, ChangedKeys, shownKeys } from "#/commands/keys.ts";

const UNCHANGED: ChangedKeys = {};

/** The commands of the app and of its plugins, with the keys that the person has given them. */
export function useKnownShortcuts({
  platform,
  kept,
  ofPlugins,
}: Pick<Shortcuts, "platform" | "kept"> & { readonly ofPlugins: ReadonlyArray<Command> }): Shortcuts {
  const [changed, setChanged] = usePreference("shortcuts", ChangedKeys, UNCHANGED);
  const format = useFormatForDisplay();
  const commands = groupsOf([...APP_COMMANDS, ...ofPlugins]).flatMap((group) => group.commands);
  const partsOf = (key: HotkeyChord) => format(key, { parts: true, platform });
  return {
    platform,
    kept,
    commands,
    changed,
    change: (id, keys) => {
      setChanged((current) => {
        const others = Record.remove(current, id);
        return keys === undefined ? others : { ...others, [id]: keys };
      });
    },
    resetAll: () => {
      setChanged(UNCHANGED);
    },
    bindings: bindingsOf(commands, changed),
    partsOf,
    labelOf: (wanted) => {
      const id = typeof wanted === "string" ? wanted : wanted.id;
      const command = commands.find((one) => one.id === id);
      const [key] = command === undefined ? [] : shownKeys(command, changed, kept, platform);
      return key === undefined ? undefined : partsOf(key).join(platform === "mac" ? "" : "+");
    },
  };
}
