import { USUAL } from "@loft/domain/Theme";
import type { Appearance, ThreadLook } from "@loft/domain/Theme";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";

import type { PageProperties } from "@loft/plugin/client/known";
import { propertiesOf } from "@loft/ui/themeProperties";

import { appearanceQuery } from "@loft/client/queries/settings";
import { makeAppearanceStore } from "@loft/client/appearance/store";
import { themeOf } from "@loft/client/appearance/themes";
import type { AppearanceServer } from "@loft/client/appearance/store";
import { keepWorn, wear } from "#/appearance/wear.ts";
import { onLeaving } from "#/connection/leaving.ts";
import { loft, loftFor } from "@loft/client/connection/rpc";

const server: AppearanceServer = {
  change: (change, isLast) => (isLast ? loftFor(change) : loft)["themes.change"](change),
};

const KEEP_AFTER_MILLISECONDS = 300;
let keeping: number | undefined;

/** One for the page, as it has one appearance. */
export const appearance = makeAppearanceStore(server, (now) => {
  wear(now);
  // Not for each step of a slider.
  window.clearTimeout(keeping);
  keeping = window.setTimeout(keepWorn, KEEP_AFTER_MILLISECONDS);
});

export function useAppearance(): Appearance | undefined {
  const { data } = useQuery(appearanceQuery);
  return useSyncExternalStore(appearance.subscribe, appearance.current) ?? data;
}

/** How the person wants threads to look. */
export const useThreadLook = (): ThreadLook => useAppearance()?.chosen ?? USUAL;

/** Those of the two themes, also while the page has on only what the style sheet says. */
export function useProperties(): PageProperties {
  const now = useAppearance() ?? { revision: 0, themes: [], chosen: USUAL };
  const { light, dark } = now.chosen;
  return {
    light: propertiesOf(themeOf(now, light).look, "light"),
    dark: propertiesOf(themeOf(now, dark).look, "dark"),
  };
}

/** The way back from whatever is on. Themes stay as they are. */
export const resetAppearance = () => {
  appearance.choose(USUAL);
};

/** Has the page wear what the server says, and what is changed here at once. To be there while somebody is signed in. */
export function AppearanceFollowed() {
  const { data } = useQuery(appearanceQuery);
  useEffect(() => {
    if (data !== undefined) {
      appearance.hear(data);
    }
  }, [data]);
  useEffect(() => onLeaving(appearance.flush), []);
  return null;
}
