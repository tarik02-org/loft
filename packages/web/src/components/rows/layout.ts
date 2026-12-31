import { usePreference } from "@loft/plugin/client/view";
import { useMemo } from "react";

import { DEFAULTS, normalize, StoredLayout } from "./model.ts";
import type { Surface } from "./model.ts";

export * from "./model.ts";

export function useRowLayout(surface: Surface) {
  const [stored, set] = usePreference(`rows/${surface}`, StoredLayout, DEFAULTS[surface]);

  return [useMemo(() => normalize(stored), [stored]), set] as const;
}
