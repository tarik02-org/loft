import { choosable } from "./Level.ts";
import type { Level } from "./Level.ts";
import type { GlobalSettings } from "./Settings.ts";

export function orderedLevels(made: ReadonlyArray<Level>, { levelOrder = [] }: GlobalSettings) {
  const remaining = new Map(choosable(made).map((level) => [level.id, level]));
  const ordered: Level[] = [];
  for (const id of levelOrder) {
    const level = remaining.get(id);
    if (level !== undefined) {
      ordered.push(level);
      remaining.delete(id);
    }
  }
  return [...ordered, ...remaining.values()];
}

export const visibleLevels = (made: ReadonlyArray<Level>, settings: GlobalSettings) =>
  orderedLevels(made, settings).filter(({ id }) => !settings.hiddenLevels?.includes(id));
