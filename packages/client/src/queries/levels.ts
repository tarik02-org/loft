import type { CreateLevel, Level, SaveLevel } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

/** Creates it, or changes the one that is there. */
export const useSaveLevel = () =>
  useChange(
    ({
      level,
      wanted,
      ...preferences
    }: { readonly level: Level | undefined; readonly wanted: SaveLevel } & Omit<CreateLevel, keyof SaveLevel>) =>
      level === undefined
        ? loft["levels.create"]({ ...wanted, ...preferences })
        : loft["levels.update"]({ levelId: level.id, ...wanted }),
    {
      reads: (_, { hideOriginal, makeDefault }) =>
        hideOriginal !== undefined || makeDefault ? [KEYS.levels, KEYS.settings] : [KEYS.levels],
    },
  );

export const useRemoveLevel = () =>
  useChange((change: { readonly levelId: LevelId; readonly replacedBy: LevelId }) => loft["levels.remove"](change), {
    reads: [KEYS.levels],
  });
