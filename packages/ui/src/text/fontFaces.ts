import * as Schema from "effect/Schema";

// The files of a font that a text is set in, for what cannot use those of the page.

export const FontFile = Schema.Struct({
  family: Schema.String,
  weight: Schema.String,
  /** The signs that are in it, as CSS has them. */
  range: Schema.String,
  url: Schema.String,
});
export type FontFile = typeof FontFile.Type;

const isIn = (range: string) => {
  const spans = [...range.matchAll(/U\+([\da-f]+)(?:-([\da-f]+))?/gi)].map(([, from = "", to = from]) => [
    Number.parseInt(from, 16),
    Number.parseInt(to, 16),
  ]);
  return (sign: string) => {
    const code = sign.codePointAt(0) ?? 0;
    return spans.length === 0 || spans.some(([from = 0, to = 0]) => from <= code && code <= to);
  };
};

const unquoted = (written: string) => written.replaceAll(/^["']|["']$/g, "");

/** The files among those that the page names for the first of some fonts which have signs of a text. */
export function fontFilesOf(fonts: string, text: string): ReadonlyArray<FontFile> {
  const [first = ""] = fonts.split(",");
  const signs = [...new Set(text)];
  // The rules of a sheet from elsewhere, as an extension may add one, cannot be read.
  const own = [...document.styleSheets].filter(({ href }) => href === null || href.startsWith(window.location.origin));
  return own.flatMap((sheet) =>
    [...sheet.cssRules].flatMap((rule) => {
      if (!(rule instanceof CSSFontFaceRule)) {
        return [];
      }
      const valueOf = (name: string) => rule.style.getPropertyValue(name);
      const [family, range] = [unquoted(valueOf("font-family")), valueOf("unicode-range")];
      const address = /url\((["']?)(.+?)\1\)/.exec(valueOf("src"))?.[2];
      return address === undefined || family !== unquoted(first.trim()) || !signs.some(isIn(range))
        ? []
        : [
            {
              family,
              weight: valueOf("font-weight"),
              range,
              url: new URL(address, sheet.href ?? document.baseURI).href,
            },
          ];
    }),
  );
}
