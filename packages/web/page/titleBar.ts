import type { Mode } from "@loft/domain/Theme";

/** The color of the title bar in the first theme: `theme.css` has it too, and is not read yet when it is wanted. */
export const TITLE_BAR: Readonly<Record<Mode, string>> = {
  light: "oklch(90.5% 0.007 196)",
  dark: "oklch(21% 0.014 196)",
};
