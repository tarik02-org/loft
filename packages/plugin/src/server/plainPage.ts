/** What a page takes of the first theme, as nothing of the app is loaded there. A test holds the two together. */
export const COLORS = {
  light: {
    "--background": "oklch(97% 0.007 196)",
    "--foreground": "oklch(13% 0.0117 196)",
    "--muted-foreground": "oklch(37% 0.0117 196)",
    "--primary": "oklch(46% 0.098 163)",
    "--primary-foreground": "oklch(100% 0 0)",
  },
  dark: {
    "--background": "oklch(12% 0.014 196)",
    "--foreground": "oklch(97% 0.0058 196)",
    "--muted-foreground": "oklch(82% 0.0093 196)",
    "--primary": "oklch(75% 0.15 163)",
    "--primary-foreground": "oklch(14% 0.02 163)",
  },
} as const;

const said = (mode: keyof typeof COLORS): string =>
  Object.entries(COLORS[mode])
    .map(([name, value]) => `${name}: ${value}`)
    .join("; ");

// The sizes are those of the page where somebody signs in.
const STYLE = `
  :root { color-scheme: light dark; font-size: 15.5px; ${said("light")} }
  @media (prefers-color-scheme: dark) { :root { ${said("dark")} } }
  * { box-sizing: border-box; margin: 0 }
  body { display: grid; place-items: center; min-height: 100vh; min-height: 100svh; padding: .9rem; background: var(--background); color: var(--foreground); font: .875rem/1.43 system-ui, sans-serif }
  main { display: grid; gap: 1.125rem; width: 100%; max-width: 18rem }
  svg { width: 2.5rem }
  h1 { font-size: 1.25rem; font-weight: 600; line-height: 1.4; letter-spacing: -.025em; text-wrap: balance }
  p { color: var(--muted-foreground) }
  form { display: grid }
  a, button { display: grid; place-items: center; height: 2.025rem; border: 0; border-radius: 2px; background: var(--primary); color: var(--primary-foreground); font: 500 1rem system-ui, sans-serif; text-decoration: none; cursor: pointer }
  a:hover, button:hover { opacity: .9 }
  :focus-visible { outline: 2px solid var(--primary); outline-offset: 2px }
  @media (min-width: 40rem) { a, button { height: 1.8rem; font-size: .875rem } }
  @media (pointer: coarse) { a, button { min-height: 44px } }
`;
/** The app's icon, which no policy has to let in as it stands in the page. */
const MARK =
  '<svg viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="96" fill="#067f5c"/><path fill="#fff" d="M176 128h56v200h112v56H176z"/></svg>';

interface PlainPage {
  /** What there is to know or to do. */
  readonly title: string;
  /** Below it: a link or a button is the main one, and a `<p>` is quieter. */
  readonly body?: string;
  readonly head?: string;
  /** Not where strangers come, who are not told that it is Loft. */
  readonly hasMark: boolean;
}

/**
 * A page that the server writes itself, where the app cannot be. It looks as Loft does and loads nothing, so its policy
 * is `default-src 'none'; style-src 'unsafe-inline'`. All of it is HTML already.
 */
export const plainPage = ({ title, body = "", head = "", hasMark }: PlainPage): string =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${head}<title>${title}</title><style>${STYLE}</style></head><body><main>${hasMark ? MARK : ""}<h1>${title}</h1>${body}</main></body></html>`;
