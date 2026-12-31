import type { Command } from "@loft/plugin/client/Command";
import type { HotkeyChord, HotkeyPlatform } from "@tanstack/react-hotkeys";
import { createContext, useContext } from "react";

import type { CommandId } from "#/commands/catalog.ts";
import type { Binding, ChangedKeys } from "#/commands/keys.ts";

/** Which commands there are now, and with which keys. */
export interface Shortcuts {
  readonly platform: HotkeyPlatform;
  /** Those that a page may not get here. */
  readonly kept: ReadonlyArray<HotkeyChord>;
  readonly commands: ReadonlyArray<Command>;
  readonly changed: ChangedKeys;
  /** Gives a command keys of the person's own, or the first ones again with `undefined`. */
  readonly change: (id: string, keys: ReadonlyArray<HotkeyChord> | undefined) => void;
  readonly resetAll: () => void;
  readonly bindings: ReadonlyArray<Binding>;
  /** Each key as it is written on this platform. */
  readonly partsOf: (key: HotkeyChord) => ReadonlyArray<string>;
  /** The keys of a command in a word, such as `⇧⌘P`; nothing if it has none. */
  readonly labelOf: (command: CommandId | Command) => string | undefined;
}

export const ShortcutsContext = createContext<Shortcuts | undefined>(undefined);

export function useShortcuts(): Shortcuts {
  const shortcuts = useContext(ShortcutsContext);
  if (shortcuts === undefined) {
    throw new Error("Shortcuts are known only in the app");
  }
  return shortcuts;
}

/** What a button is called, with its keys. */
export const withKeys = (title: string, keys: string | undefined): string =>
  keys === undefined ? title : `${title} (${keys})`;
