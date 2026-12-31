import { themeOf } from "@loft/client/appearance/themes";
import type { NamedTheme } from "@loft/client/appearance/themes";
import type { Appearance, Mode } from "@loft/domain/Theme";
import { BUNDLED, propertiesOf } from "@loft/ui/themeProperties";
import { onTitleBar } from "@loft/ui/titleBar";

import { colorTopEdge } from "#/appearance/topEdge.ts";
import { calmWanted, colorTitleBar, darkWanted, KEPT_AS, putOn } from "#/appearance/worn.ts";
import type { Properties, Worn } from "#/appearance/worn.ts";
import { host } from "#/host/here.ts";

/** `theme.css` says what the first one does, so there is nothing to put over that. */
const over = ({ id, look }: NamedTheme, mode: Mode): Properties => (id === "loft" ? {} : propertiesOf(look, mode));

function wornOf(appearance: Appearance): Worn {
  const { mode, motion, closeButtons, closeOnIcon, light, dark } = appearance.chosen;
  const [byDay, byNight] = [themeOf(appearance, light), themeOf(appearance, dark)];
  const bundled = new Set<string>([...BUNDLED.sans, ...BUNDLED.mono]);
  const fonts = [byDay, byNight].flatMap(({ look }) => [look.font, look.mono]).filter((name) => bundled.has(name));
  return {
    mode,
    motion,
    closeButtons,
    closeOnIcon,
    light: over(byDay, "light"),
    dark: over(byNight, "dark"),
    fonts: [...new Set(fonts)],
  };
}

let last: Worn | undefined;

function put(worn: Worn) {
  putOn(worn);
  const look = getComputedStyle(document.documentElement);
  colorTitleBar(look.getPropertyValue("--sidebar"));
  colorTopEdge(look.getPropertyValue("--background"));
}

/** Dresses the page. Nothing is drawn by React for it. */
export function wear(appearance: Appearance) {
  last = wornOf(appearance);
  put(last);
  host.showMode(last.mode);
}

/** Has the page begin with what it wears now. */
export function keepWorn() {
  if (last !== undefined) {
    localStorage.setItem(KEPT_AS, JSON.stringify(last));
  }
}

const putAgain = () => {
  if (last !== undefined) {
    put(last);
  }
};
for (const wanted of [darkWanted, calmWanted]) {
  wanted.addEventListener("change", putAgain);
}
onTitleBar(putAgain);
