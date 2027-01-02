import * as Base64 from "effect/encoding/Base64";

import type { Drawn } from "#/text/diagramOf.ts";

// A drawing as a picture of its own. A browser runs no script of a picture, loads nothing for it, and keeps its styles
// and all that it draws within its edges. So whoever wrote the diagram, nothing of it gets onto the page.

/** What the drawing takes its colors from, by what the page calls them. */
const COLORS = {
  bg: "--code-background",
  fg: "--foreground",
  muted: "--muted-foreground",
  line: "--muted-foreground",
  surface: "--background",
  "surface-alt": "--muted",
  border: "--field-line",
  accent: "--primary",
  critical: "--destructive",
  "series-1": "--code-function",
  "series-2": "--code-special",
  "series-3": "--code-string",
  "series-4": "--code-keyword",
  "series-5": "--code-type",
  "series-6": "--code-constant",
  "series-7": "--code-deleted",
  "series-8": "--code-comment",
} as const;

/** The colors of the page as styles of the picture, which has to bring along all that it needs. */
export function colorsOf(valueOf: (name: string) => string): string {
  const colors = Object.entries(COLORS).map(([name, property]) => `--pele-${name}:${valueOf(property)};`);
  return `svg{${colors.join("")}background:var(--pele-bg)}`;
}

/** As large as it is seen in the viewer at first, and sharp where it is pasted. */
const LARGE = 2;

/** All of it as one file. */
export const pictureOf = ({ svg, width, height }: Drawn, styles: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width * LARGE}" height="${height * LARGE}" viewBox="0 0 ${width} ${height}"><style><![CDATA[${styles}]]></style>${svg}</svg>`;

export const addressOf = (picture: string): string => `data:image/svg+xml;base64,${Base64.encode(picture)}`;
