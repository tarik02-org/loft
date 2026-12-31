import type { ToldEquipment } from "../../src/agent/threadEquipment.ts";

/** For a thread that has none. */
export const NOTHING_TOLD: ToldEquipment = {
  atFirst: new Set(),
  servers: "",
  plugins: [],
  takeable: "",
  hasServers: false,
};
