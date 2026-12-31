import { BUNDLED, SYSTEM } from "#/theme/themeProperties.ts";

const known = new Set<string>([SYSTEM, ...BUNDLED.sans, ...BUNDLED.mono]);

const LETTERS = "mmmmmmmmmmlliWQ@ю0";
let ruler: CanvasRenderingContext2D | null | undefined;

/** Whether the device has a font, or the app brings it along. The browser tells no list, but letters have other widths. */
export function hasFont(name: string): boolean {
  if (known.has(name)) {
    return true;
  }
  ruler ??= document.createElement("canvas").getContext("2d");
  if (ruler === null) {
    return true;
  }
  const pen = ruler;
  const widthIn = (family: string) => {
    pen.font = `72px ${family}`;
    return pen.measureText(LETTERS).width;
  };
  // A font may be as wide as one of these, but not as all.
  return ["monospace", "serif", "sans-serif"].some((other) => widthIn(`"${name}", ${other}`) !== widthIn(other));
}
