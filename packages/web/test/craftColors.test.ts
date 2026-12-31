import { builtIn } from "@loft/client/appearance/builtInThemes";
import { COLORS } from "@loft/plugin-crafts/colors";
import { OUTSIDE } from "@loft/plugin-crafts/outside";
import { propertiesOf } from "@loft/ui/themeProperties";
import { expect, it } from "vite-plus/test";

// The server gives pages to people outside, and knows no themes: what it has written down is to be the theme "Rafter".

it.each(["light", "dark"] as const)("shows crafts outside as Loft looks by itself, %s", (mode) => {
  const all = propertiesOf(builtIn("loft").look, mode);
  expect(OUTSIDE[mode]).toEqual(Object.fromEntries(COLORS.map((name) => [name, all[name]])));
});
