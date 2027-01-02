import type { PicturePlace } from "@loft/domain/LineComment";
import { useState } from "react";
import type { KeyboardEvent, MouseEvent } from "react";

import { cn } from "#/base/utils.ts";
import type { Size } from "#/media/zoom.ts";

/** A comment on a place in a picture, by its number among those of the file. */
export interface Pin {
  readonly key: string;
  readonly number: number;
  readonly place: PicturePlace;
  /** The picture is another one since. */
  readonly isOutdated: boolean;
}

export interface Pinning {
  readonly pins: ReadonlyArray<Pin>;
  /** Shows what was said there. */
  readonly onOpen: (key: string) => void;
  readonly onChoose: (place: PicturePlace) => void;
}

const LOOK = "flex size-5 items-center justify-center rounded-full text-2xs font-semibold tabular-nums";
const lookOf = (isOutdated: boolean) =>
  isOutdated ? "bg-popover text-muted-foreground" : "bg-primary text-primary-foreground";

/** The same number beside what was said. */
export const PinNumber = ({ number, isOutdated }: Pick<Pin, "number" | "isOutdated">) => (
  <span className={cn(LOOK, lookOf(isOutdated))}>{number}</span>
);

/** From 0 to 1, from the top left corner. */
interface Point {
  readonly x: number;
  readonly y: number;
}
const MIDDLE: Point = { x: 0.5, y: 0.5 };
/** What a key does to the cross, in steps. */
const WAYS: Readonly<Record<string, readonly [x: number, y: number]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};
const STEP = 0.01;
const between = (share: number) => Math.min(1, Math.max(0, share));

type Side = PicturePlace["side"];

interface PinsProps extends Pinning {
  /** What is in the picture, by its name. */
  readonly label: string;
  /** In the same pixels as the pictures, which all begin at its top left corner. */
  readonly room: Size;
  /** The pictures in it. A comment on one that isn't there is on the other one. */
  readonly pictures: Readonly<Partial<Record<Side, Size>>>;
  /** Which picture is seen so far from the left, if not all of both are. */
  readonly sideAt: (x: number) => Side | undefined;
}

/** What is over a picture: where it was commented on, and all of it to be pressed for one more. */
export function Pins({ pins, onOpen, onChoose, label, room, pictures, sideAt }: PinsProps) {
  const [cross, setCross] = useState(MIDDLE);

  const choose = ({ x, y }: Point) => {
    const at = { x: x * room.width, y: y * room.height };
    const sides = [sideAt(x)].flatMap((side) => side ?? (["new", "old"] as const));
    for (const side of sides) {
      const size = pictures[side];
      if (size !== undefined && at.x <= size.width && at.y <= size.height) {
        onChoose({
          side,
          x: Math.round(at.x),
          y: Math.round(at.y),
          width: Math.round(size.width),
          height: Math.round(size.height),
        });
        return;
      }
    }
  };
  const press = ({ detail, clientX, clientY, currentTarget }: MouseEvent) => {
    const { left, top, width, height } = currentTarget.getBoundingClientRect();
    // A key presses it nowhere.
    choose(detail === 0 ? cross : { x: between((clientX - left) / width), y: between((clientY - top) / height) });
  };
  const move = (event: KeyboardEvent) => {
    const way = WAYS[event.key];
    if (way !== undefined && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const [x, y] = way.map((steps) => steps * STEP * (event.shiftKey ? 10 : 1));
      setCross((now) => ({ x: between(now.x + (x ?? 0)), y: between(now.y + (y ?? 0)) }));
    }
  };
  const placed = pins.flatMap((pin) => {
    const { side: wanted, x, y, width, height } = pin.place;
    const side = pictures[wanted] === undefined ? (wanted === "old" ? "new" : "old") : wanted;
    const size = pictures[side];
    if (size === undefined || width === 0 || height === 0) {
      return [];
    }
    const at = { x: ((x / width) * size.width) / room.width, y: ((y / height) * size.height) / room.height };
    return (sideAt(at.x) ?? side) === side ? [{ ...pin, at }] : [];
  });

  return (
    <>
      <button
        type="button"
        aria-label={`Comment on a place in ${label}`}
        className="group/place absolute inset-0 cursor-crosshair rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={press}
        onKeyDown={move}
      >
        <span
          className="pointer-events-none absolute hidden size-5 -translate-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.6),inset_0_0_0_1px_rgb(0_0_0/0.6)] group-focus-visible/place:block"
          style={styleAt(cross)}
        />
      </button>
      {placed.map(({ key, number, place, isOutdated, at }) => (
        <button
          key={key}
          type="button"
          aria-label={`Comment ${number}${place.side === "old" ? " on the old picture" : ""}${isOutdated ? ", outdated" : ""}`}
          title={isOutdated ? "The picture has changed since" : undefined}
          className={cn(
            LOOK,
            lookOf(isOutdated),
            "absolute z-2 -translate-1/2 cursor-pointer shadow-sm ring-2 ring-background outline-none focus-visible:ring-ring pointer-coarse:after:absolute pointer-coarse:after:-inset-3",
          )}
          style={styleAt(at)}
          onClick={() => {
            onOpen(key);
          }}
        >
          {number}
        </button>
      ))}
    </>
  );
}

const styleAt = ({ x, y }: Point) => ({ left: `${x * 100}%`, top: `${y * 100}%` });
