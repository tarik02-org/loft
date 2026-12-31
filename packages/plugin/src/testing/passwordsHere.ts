import type { StoreName } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";

import { makeAdded } from "../Opening.ts";
import { Keychain } from "../server/Keychain.ts";
import { PasswordPlaces } from "../server/PasswordPlaces.ts";
import type { PasswordPlace } from "../server/PasswordPlaces.ts";
import { TurnedOff } from "../server/TurnedOff.ts";

const BETWEEN = "\n";
/** Nobody reads a word of it as it is kept, and there is no more to it. */
const turned = (all: Uint8Array) => all.map((byte) => byte ^ 0x5a);

/** Seals for a plugin as Loft does, as far as a plugin can tell: under another name nothing opens. */
export const keychainTest = Layer.mock(Keychain, {
  seal: (name, secret) =>
    Effect.sync(() => turned(new TextEncoder().encode(`${name}${BETWEEN}${Redacted.value(secret)}`))),
  open: (name, sealed) =>
    Effect.sync(() => {
      const [of = "", ...secret] = new TextDecoder().decode(turned(sealed)).split(BETWEEN);
      return of === name ? Option.some(Redacted.make(secret.join(BETWEEN))) : Option.none();
    }),
});

/** Where a plugin puts places for passwords, and which of its connections a person has turned off. */
export const makePasswordsHere = Effect.gen(function* () {
  const added = yield* makeAdded<PasswordPlace>();
  const off = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  return {
    layer: Layer.mergeAll(
      keychainTest,
      Layer.succeed(PasswordPlaces, { add: added.add, changed: Effect.void, opened: () => Effect.void }),
      Layer.succeed(TurnedOff, {
        has: (row) => Effect.map(SubscriptionRef.get(off), (rows) => rows.has(row)),
        changes: Stream.map(SubscriptionRef.changes(off), () => undefined),
        forget: (row) => SubscriptionRef.update(off, (rows) => new Set([...rows].filter((one) => one !== row))),
      }),
    ),
    names: Effect.map(added.all, (all) => all.map(({ thing }): string => thing.name)),
    place: (name: StoreName) =>
      Effect.flatMap(added.all, (all) =>
        Effect.fromNullishOr(all.find(({ thing }) => thing.name === name)?.thing),
      ).pipe(Effect.orDie),
    turnedOff: SubscriptionRef.get(off),
    /** By the key of its row in the settings. */
    turn: (row: string, to: "off" | "on") =>
      SubscriptionRef.update(off, (rows) => new Set([...rows, row].filter((one) => to === "off" || one !== row))),
  };
});
