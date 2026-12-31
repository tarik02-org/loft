import { expect, it } from "vite-plus/test";

import { readReleasePlace, writeReleasePlace } from "./ReleasePlace.ts";

it.each([
  ["mira/rower", "mira/rower"],
  [" https://github.com/mira/rower ", "mira/rower"],
  ["https://github.com/mira/rower/releases/tag/v1.0.0", "mira/rower"],
  ["https://gitlab.example.com/boats/small/rower", "https://gitlab.example.com/boats/small/rower"],
  ["https://gitlab.example.com/boats/rower.git", "https://gitlab.example.com/boats/rower"],
  ["https://gitlab.example.com/boats/rower/-/releases", "https://gitlab.example.com/boats/rower"],
])("reads %s as %s", (text, wanted) => {
  const place = readReleasePlace(text);
  expect(place === undefined ? undefined : writeReleasePlace(place)).toBe(wanted);
});

it.each(["rower", "https://github.com/mira", "https://gitlab.example.com/rower", "ssh://git@example.com/a/b", ""])(
  "knows no repository in “%s”",
  (text) => {
    expect(readReleasePlace(text)).toBeUndefined();
  },
);
