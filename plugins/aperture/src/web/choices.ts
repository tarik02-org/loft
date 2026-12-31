import type { PlaceOption } from "@loft/plugin/client/PlaceOptions";
import * as Effect from "effect/Effect";

import {
  NEVER,
  NOT_A_SIZE,
  PARTS,
  SCALE,
  SCALES,
  SIZE,
  SIZES,
  SLEEPS,
  TIMES,
  USUAL,
  WAY_OUT,
  sizeIn,
  sizeName,
  sizeText,
  sleepsIn,
  timeName,
} from "../browserSettings.ts";
import { ITSELF } from "../Way.ts";
import type { Aperture } from "./aperture.ts";

const AS_USUAL = { value: USUAL, name: "Aperture's default" };

/** What a place says of the browsers in it. */
export const choicesOf = (client: Aperture["client"]): ReadonlyArray<PlaceOption> => [
  {
    name: WAY_OUT,
    section: PARTS.browsers,
    part: PARTS.wayOut,
    choices: [{ value: ITSELF, name: "Aperture directly" }],
    more: (zoneId) =>
      Effect.map(
        client.ways({ place: zoneId === undefined ? { _tag: "Everywhere" } : { _tag: "Zone", id: zoneId } }),
        (all) => all.map(({ id, name }) => ({ value: id, name })),
      ),
  },
  {
    name: SIZE,
    section: PARTS.browsers,
    part: PARTS.size,
    choices: [AS_USUAL, ...SIZES.map((size) => ({ value: sizeText(size), name: sizeName(size) }))],
    other: {
      label: "Width and height",
      placeholder: "1600 × 1000",
      read: (written) => {
        const size = sizeIn(written);
        return size && sizeText(size);
      },
      not: NOT_A_SIZE,
      nameOf: (kept) => {
        const size = sizeIn(kept);
        return size === undefined ? AS_USUAL.name : sizeName(size);
      },
    },
  },
  {
    name: SCALE,
    section: PARTS.browsers,
    part: PARTS.scale,
    choices: [
      { value: SCALES[0], name: "1×" },
      { value: SCALES[1], name: "1.5×" },
      { value: SCALES[2], name: "2×" },
    ],
  },
  {
    name: SLEEPS,
    section: PARTS.browsers,
    part: PARTS.sleeps,
    choices: [
      AS_USUAL,
      ...TIMES.map((minutes) => ({ value: minutes, name: timeName(minutes * 60) })),
      { value: NEVER, name: "Never" },
    ],
    problems: (value) => {
      const seconds = sleepsIn(value);
      return seconds === undefined ? Effect.succeed([]) : client.refusedSleep({ seconds });
    },
  },
];
