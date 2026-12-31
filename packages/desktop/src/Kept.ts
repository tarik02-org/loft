import { Onboarding } from "@loft/domain/Onboarding";
import type { WhereState } from "@loft/domain/Onboarding";
import { Chosen } from "@loft/domain/Theme";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Server } from "./address.ts";

const Place = Schema.Struct({
  x: Schema.Int,
  y: Schema.Int,
  width: Schema.Int,
  height: Schema.Int,
  isMaximized: Schema.Boolean,
});
export type Place = typeof Place.Type;

/** What the shell remembers. Who is signed in is not here: that is a cookie of the server. */
export const Kept = Schema.Struct({
  /** Their origins. The one that was opened last is the first. */
  servers: Schema.Array(Server),
  /** As the app was last, so that the window has the right frame before the app is there. */
  mode: Chosen.fields.mode,
  /** Those whose app keeps clear of the buttons of a window without a frame, as far as is known. */
  frameless: Schema.Array(Server).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** The hashes of the keys of those that answer TLS with one of their own. No other key is taken in its place. */
  pins: Schema.Array(Schema.Struct({ server: Server, pin: Schema.String })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  place: Schema.NullOr(Place),
  /** The one of them that this app has installed on this computer. */
  local: Schema.NullOr(Server).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** How far the person is in it; nothing for who was connected to a server before there was any. */
  onboarding: Schema.NullOr(Onboarding).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});
export type Kept = typeof Kept.Type;

const NOTHING: Kept = {
  servers: [],
  mode: "system",
  frameless: [],
  pins: [],
  place: null,
  local: null,
  onboarding: null,
};

const KeptText = Schema.fromJsonString(Kept);
export const writeKept = Schema.encodeSync(KeptText);
const decodeKept = Schema.decodeUnknownOption(KeptText);
/** Without the file, or with one that cannot be read, the shell begins anew: an address is soon written again. */
export const readKept = (text: string | undefined): Kept => Option.getOrElse(decodeKept(text), () => NOTHING);

/** What the person is led through; nothing for who was connected to a server before the app led anybody. */
export const onboardingOf = ({ servers, onboarding }: Kept): Onboarding | undefined =>
  onboarding ?? (servers.length === 0 ? {} : undefined);
export const withWhere = (kept: Kept, where: WhereState): Kept => {
  const onboarding = onboardingOf(kept);
  return onboarding === undefined ? kept : { ...kept, onboarding: { ...onboarding, where } };
};

export const withServer = (kept: Kept, origin: Server): Kept => ({
  ...withWhere(kept, { _tag: "Done" }),
  servers: [origin, ...kept.servers.filter((other) => other !== origin)],
});
export const withoutServer = (kept: Kept, origin: Server): Kept => ({
  ...kept,
  servers: kept.servers.filter((other) => other !== origin),
  // Without any, it is as at the first start.
  onboarding: kept.servers.every((other) => other === origin) ? null : kept.onboarding,
  frameless: kept.frameless.filter((other) => other !== origin),
  pins: kept.pins.filter(({ server }) => server !== origin),
  local: kept.local === origin ? null : kept.local,
});
export const pinOf = (kept: Kept, origin: Server): string | undefined =>
  kept.pins.find(({ server }) => server === origin)?.pin;
export const withPin = (kept: Kept, origin: Server, pin: string): Kept => ({
  ...kept,
  pins: [...kept.pins.filter(({ server }) => server !== origin), { server: origin, pin }],
});
export const withFrameless = (kept: Kept, origin: Server, isFrameless: boolean): Kept => ({
  ...kept,
  frameless: [...kept.frameless.filter((other) => other !== origin), ...(isFrameless ? [origin] : [])],
});

export interface Area {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
const USUAL = { width: 1280, height: 820 };
/** How much of the top of a window has to be on a screen, so that a pointer can take it. */
const HANDLE = { width: 120, height: 32 };

const overlap = (from: number, length: number, otherFrom: number, otherLength: number): number =>
  Math.min(from + length, otherFrom + otherLength) - Math.max(from, otherFrom);

/** Where a window goes: where it was, unless the screen that it was on is gone. */
export function boundsFor(place: Place | null, screens: ReadonlyArray<Area>): Partial<Area> & typeof USUAL {
  if (place === null) {
    return USUAL;
  }
  const { x, y, width, height } = place;
  const isInReach = screens.some(
    (screen) =>
      overlap(x, width, screen.x, screen.width) >= HANDLE.width &&
      overlap(y, HANDLE.height, screen.y, screen.height) >= HANDLE.height,
  );
  return isInReach ? { x, y, width, height } : { width, height };
}
