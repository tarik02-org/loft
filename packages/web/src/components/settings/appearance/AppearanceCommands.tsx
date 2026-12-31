import { resetAppearance } from "#/appearance/appearance.ts";
import { useCommands } from "@loft/client/commands/offers";

/** The way back from a theme that cannot be read, from anywhere and by the keyboard alone. */
export function AppearanceCommands() {
  useCommands({ "appearance.reset": resetAppearance }, { isInDialog: true });
  return null;
}
