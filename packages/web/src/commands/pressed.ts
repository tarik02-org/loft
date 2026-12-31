import type { Command } from "@loft/plugin/client/Command";
import { matchesKeyboardEvent } from "@tanstack/react-hotkeys";
import type { HotkeyPlatform } from "@tanstack/react-hotkeys";

import { isHeard, placed } from "@loft/client/commands/keys";
import type { Binding, Place } from "@loft/client/commands/keys";

/** What was meant as itself, wherever it is. Browsers zoom with the signs. */
const MEANT = /^[a-z0-9+=-]$/i;

/**
 * The commands that a key press may mean, the first one first. A key means what it writes, and on layouts such as the
 * Ukrainian one the letter of its place. A sign counts by its place too if nothing has what was written.
 */
export function commandsFor(
  event: KeyboardEvent,
  place: Place,
  bindings: ReadonlyArray<Binding>,
  platform: HotkeyPlatform,
): ReadonlyArray<Command> {
  const heard = bindings.filter((binding) => isHeard(binding, place, platform));
  const written = heard.filter(({ key }) => matchesKeyboardEvent(event, key, platform));
  const found =
    written.length > 0 || MEANT.test(event.key)
      ? written
      : heard.filter(({ key }) => matchesKeyboardEvent(event, placed(key, platform), platform));
  return [...new Set(found.map(({ command }) => command))];
}
