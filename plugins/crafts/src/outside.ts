import type { Looks } from "./dress.ts";

/**
 * How a page looks to somebody outside, who has no theme here: as Loft does by itself. The server knows no themes, so it is
 * written down; `web/test/craftColors.test.ts` holds it to the theme "Rafter".
 */
export const OUTSIDE: Looks = {
  light: {
    "--background": "oklch(97% 0.007 196)",
    "--foreground": "oklch(13% 0.0117 196)",
    "--muted-foreground": "oklch(37% 0.0117 196)",
    "--card": "oklch(100% 0.0047 196)",
    "--border": "oklch(20% 0.014 196 / 20%)",
    "--primary": "oklch(46% 0.098 163)",
    "--primary-foreground": "oklch(100% 0 0)",
    "--link": "oklch(41% 0.074 180)",
    "--success": "oklch(51% 0.14 150)",
    "--warning": "oklch(59% 0.126 70)",
    "--destructive": "oklch(50% 0.2 27)",
    "--info": "oklch(52% 0.13 245)",
    "--font-sans": '"Golos Text Variable", "Golos Fallback", "Segoe UI", system-ui, sans-serif',
    "--font-mono": '"Geist Mono Variable", "Geist Mono Fallback", Consolas, ui-monospace, monospace',
    "--radius": "2px",
  },
  dark: {
    "--background": "oklch(12% 0.014 196)",
    "--foreground": "oklch(97% 0.0058 196)",
    "--muted-foreground": "oklch(82% 0.0093 196)",
    "--card": "oklch(24% 0.014 196)",
    "--border": "oklch(100% 0 0 / 16%)",
    "--primary": "oklch(75% 0.15 163)",
    "--primary-foreground": "oklch(14% 0.02 163)",
    "--link": "oklch(85% 0.11 178)",
    "--success": "oklch(76% 0.16 152)",
    "--warning": "oklch(84% 0.15 85)",
    "--destructive": "oklch(66% 0.2 26)",
    "--info": "oklch(75% 0.12 238)",
    "--font-sans": '"Golos Text Variable", "Golos Fallback", "Segoe UI", system-ui, sans-serif',
    "--font-mono": '"Geist Mono Variable", "Geist Mono Fallback", Consolas, ui-monospace, monospace',
    "--radius": "2px",
  },
};
