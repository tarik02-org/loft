import type { TurnedOff } from "@loft/domain/TurnedOff";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";

export const useSetTurnedOff = () =>
  useChange((wanted: TurnedOff & { readonly isOff: boolean }) => loft["turnedOff.set"](wanted), {
    reads: [KEYS.turnedOff, KEYS.equipment, KEYS.models, KEYS.environments],
  });
