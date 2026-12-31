import { ThemeRpcs } from "@loft/domain/ThemeRpcs";
import * as Effect from "effect/Effect";

import { Themes } from "./Themes.ts";

export const themeRpcs = ThemeRpcs.toLayer(
  Effect.map(Themes, (themes) =>
    ThemeRpcs.of({
      "themes.appearance": () => themes.appearance,
      "themes.change": (change) => themes.change(change),
    }),
  ),
);
