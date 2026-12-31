import { settingsParts } from "@loft/domain/SettingsPart";
import * as Plural from "@loft/utils/Plural";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { PLUGIN } from "./mention.ts";

// What a place says of the browsers in it, as the settings keep it.

/** As Aperture has it, also where a wider place says otherwise. */
export const USUAL = "usual";

export const SIZE = `${PLUGIN}/page-size`;
export const SCALE = `${PLUGIN}/scale`;
export const SLEEPS = `${PLUGIN}/sleeps-after`;
/** A `WayId`, or `ITSELF`. */
export const WAY_OUT = `${PLUGIN}/way-out`;

/** In pixels of the page. */
interface PageSize {
  readonly width: number;
  readonly height: number;
}
/** How a tab begins; what is left out is as Aperture has it. */
export type TabSize = Partial<PageSize> & { readonly scale?: number };

/** What Aperture gives a page of a desktop. Its browser makes no window that is narrower. */
const LEAST: PageSize = { width: 500, height: 64 };
const MOST: PageSize = { width: 4096, height: 4096 };

/** `1440x900`, as it is kept, or as somebody writes it. */
export function sizeIn(said: unknown): PageSize | undefined {
  const [, width, height] = (typeof said === "string" ? /^\s*(\d+)\s*[x×*]\s*(\d+)\s*$/i.exec(said) : null) ?? [];
  const size = { width: Number(width), height: Number(height) };
  const isOne =
    size.width >= LEAST.width && size.width <= MOST.width && size.height >= LEAST.height && size.height <= MOST.height;
  return isOne ? size : undefined;
}
export const sizeText = ({ width, height }: PageSize): string => `${width}x${height}`;
export const sizeName = ({ width, height }: PageSize): string => `${width} × ${height}`;
export const SIZES: ReadonlyArray<PageSize> = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];
export const NOT_A_SIZE = `Write the width and the height, such as 1600 × 1000: from ${sizeName(LEAST)} to ${sizeName(MOST)}`;

export const SCALES = [1, 1.5, 2] as const;

export const NEVER = "never";
/** In minutes. */
export const TIMES = [5, 15, 30, 60, 4 * 60, 24 * 60] as const;

const decodeNumber = Schema.decodeUnknownOption(Schema.Finite);
/** The sizes and scales that are not Aperture's own; nothing where all is. */
export function tabSizeIn(size: unknown, scale: unknown): TabSize | undefined {
  const pixels = Option.getOrElse(decodeNumber(scale), () => 1);
  const said = { ...sizeIn(size), ...(pixels === 1 ? {} : { scale: pixels }) };
  return Object.keys(said).length === 0 ? undefined : said;
}
/** After how many seconds a browser sleeps, `null` for never; nothing where Aperture says it. */
export const sleepsIn = (said: unknown): number | null | undefined =>
  said === NEVER ? null : Option.getOrUndefined(Option.map(decodeNumber(said), (minutes) => minutes * 60));

/** `15 minutes`, `4 hours`, `1 day`. */
export function timeName(seconds: number): string {
  const units = [
    [24 * 60 * 60, "day"],
    [60 * 60, "hour"],
    [60, "minute"],
  ] as const;
  const [size, name] = units.find(([unit]) => seconds % unit === 0) ?? [1, "second"];
  return Plural.count(seconds / size, name);
}

export const PARTS = settingsParts({
  browsers: { title: "Browsers", words: "aperture tabs pages sessions" },
  wayOut: {
    title: "Connects through",
    description: "For new browsers: from where sites are asked.",
    words: "proxy vpn socks network address ip country environment tunnel",
  },
  size: {
    title: "Page size",
    description: "Of a tab that an agent opens. Once you work in it, it fits its place on your screen.",
    words: "viewport resolution width height window browser",
  },
  scale: {
    title: "Scale",
    description: "How sharp the same tabs are drawn. Once you work in one, it goes by your screen.",
    words: "device pixel ratio retina sharp zoom dpr browser",
  },
  sleeps: {
    title: "Sleeps after",
    description: "For new browsers: how long nobody uses one before it sleeps.",
    words: "suspend idle timeout browser session",
  },
});
