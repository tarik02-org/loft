import { PeleError } from "pele/lazy";
import * as Base64 from "effect/encoding/Base64";

import { diagramOf, prepare } from "#/text/diagramOf.ts";
import type { Drawn } from "#/text/diagramOf.ts";
import type { FontFile } from "#/text/fontFaces.ts";

// Draws one diagram, beside the page: it goes on however long that takes, and can end it.

export interface Asked {
  readonly source: string;
  readonly width: number;
  readonly font: string;
  readonly size: number;
  readonly files: ReadonlyArray<FontFile>;
}

export type Answer =
  /** All that it needs is here. From now on it takes only as long as the diagram does. */
  | { readonly _tag: "Begins" }
  /** With the fonts that it is set in, as styles. */
  | { readonly _tag: "Drawn"; readonly drawn: Drawn; readonly fonts: string }
  | { readonly _tag: "Refused" }
  | { readonly _tag: "Broken"; readonly why: string };

// SAFETY: a worker has the same set of fonts as a page, but for its name, and the types here are those of a page.
const { fonts } = globalThis as unknown as Pick<Document, "fonts">;

/** Has the drawing measured in a font, and answers with what brings it along. */
const bringFont = ({ family, weight, range, url }: FontFile): Promise<string> =>
  fetch(url)
    .then((answer) => answer.arrayBuffer())
    .then((bytes) =>
      new FontFace(family, bytes, { weight, unicodeRange: range }).load().then((font) => {
        fonts.add(font);
        const address = `data:font/woff2;base64,${Base64.encode(new Uint8Array(bytes))}`;
        return `@font-face{font-family:"${family}";font-weight:${weight};unicode-range:${range};src:url(${address})}`;
      }),
    );

const say = (answer: Answer) => {
  // A worker has no origin to name.
  globalThis.postMessage(answer, {});
};

const draw = ({ source, files, ...room }: Asked): Promise<Answer> => {
  // Without its font it is set in one of the system.
  const styles = Promise.all(files.map((file) => bringFont(file).catch(() => "")));
  return Promise.all([styles, prepare(source)]).then(([fontFaces]) => {
    say({ _tag: "Begins" });
    return { _tag: "Drawn", drawn: diagramOf(source, room), fonts: fontFaces.join("") };
  });
};

globalThis.addEventListener("message", ({ data }: MessageEvent<Asked>) => {
  void draw(data)
    .catch((error: unknown): Answer =>
      error instanceof PeleError ? { _tag: "Refused" } : { _tag: "Broken", why: String(error) },
    )
    .then(say);
});
