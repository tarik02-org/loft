import type { Level, SaveLevel } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

/** Creates it, or changes the one that is there. */
export const useSaveLevel = () =>
  useChange(
    ({ level, wanted }: { readonly level: Level | undefined; readonly wanted: SaveLevel }) =>
      level === undefined ? loft["levels.create"](wanted) : loft["levels.update"]({ levelId: level.id, ...wanted }),
    { reads: [KEYS.levels] },
  );

export const useRemoveLevel = () =>
  useChange((change: { readonly levelId: LevelId; readonly replacedBy: LevelId }) => loft["levels.remove"](change), {
    reads: [KEYS.levels],
  });
