import { PicturePlace } from "@loft/domain/LineComment";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodePlace = Schema.decodeUnknownOption(PicturePlace);

const OLD = " in the old picture";
const FIRST_LINE = /^At (\d+), (\d+) of (\d+) × (\d+) px( in the old picture)?[ \t]*(?:\r?\n|$)/;

/** What a comment begins with where the host has no places in pictures: as people there read it, and `placeIn` too. */
export const withPlace = ({ side, x, y, width, height }: PicturePlace, body: string): string =>
  `At ${x}, ${y} of ${width} × ${height} px${side === "old" ? OLD : ""}\n\n${body}`;

/** What a comment says besides where that is, for who sees its pin. */
export const withoutPlace = (body: string): string =>
  placeIn(body) === undefined ? body : body.replace(FIRST_LINE, "").trimStart();

/** Nothing for one that says it in any other way: that is about the file. */
export const placeIn = (body: string): PicturePlace | undefined => {
  const found = FIRST_LINE.exec(body);
  if (found === null) {
    return undefined;
  }
  const [x, y, width, height] = found.slice(1, 5).map(Number);
  return Option.getOrUndefined(decodePlace({ side: found[5] === undefined ? "new" : "old", x, y, width, height }));
};
