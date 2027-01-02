import { passingOver, throughOutages } from "@loft/database/statements";
import { isOffText } from "@loft/domain/TurnedOff";
import { NO_ZONE } from "@loft/domain/Zones";
import type { Self } from "@loft/plugin/Self";
import { PasswordPlaces, PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import type { PasswordPlace } from "@loft/plugin/server/PasswordPlaces";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import { Lasting, LASTING } from "../Vault.ts";
import type { Vault, VaultId, VaultProblem } from "../Vault.ts";
import { Vaults } from "./Vaults.ts";

/** Also what another server on the database has added or locked. */
const LOOKS_AGAIN = "1 minute";
const SYNCS = "1 hour";
/** For how long almost all codes are good. */
const LASTS = 30_000;

const isLasting = Schema.is(Lasting);
const CHOICES = Lasting.literals.map((id) => {
  const { title, hint } = LASTING[id];
  return hint === undefined ? { id, title } : { id, title, hint };
});

const closed = <A>(effect: Effect.Effect<A, VaultProblem>) =>
  Effect.catchTag(effect, "VaultProblem", ({ detail, isLocked = false }) => new PlaceClosed({ detail, isLocked }));

/** Each vault as a place for passwords. */
export class VaultPlaces extends Context.Service<
  VaultPlaces,
  {
    /** Has the places be those of the vaults that there are. */
    readonly fit: Effect.Effect<void>;
  }
>()("@loft/plugin-bitwarden/server/VaultPlaces") {}

const makePlaces = Effect.fn("makePlaces")(function* () {
  const vaults = yield* Vaults;
  const places = yield* PasswordPlaces;
  const turnedOff = yield* TurnedOff;
  const there = yield* FiberMap.make<VaultId>();

  const placeOf = (vault: Vault): PasswordPlace => {
    const { id, name, email: whose } = vault;
    /** The place stays there, so that whoever has asked for a login of it hears why they do not get it. */
    const whileOn = <A>(effect: Effect.Effect<A, PlaceClosed>) =>
      Effect.flatMap(turnedOff.has(id), (off) =>
        off ? Effect.fail(new PlaceClosed({ detail: isOffText(`Bitwarden of ${whose}`) })) : effect,
      );
    return {
      name,
      title: "Bitwarden",
      zones: Effect.map(vaults.list, (all) => all.find((one) => one.id === id)?.zones ?? NO_ZONE),
      credentials: Effect.flatMap(turnedOff.has(id), (off) => (off ? Effect.succeed([]) : vaults.credentials(id))),
      open: (ref) => whileOn(closed(vaults.open(id, ref))),
      codeNow: (ref) =>
        Effect.zipWith(whileOn(closed(vaults.codeNow(id, ref))), Clock.currentTimeMillis, (code, now) =>
          code === undefined ? undefined : { code, lasts: LASTS - (now % LASTS) },
        ),
      lock: {
        about: Effect.map(vaults.list, (all) => {
          const { name: called, email, lasting } = all.find((one) => one.id === id) ?? vault;
          return {
            account: `${email} (${called})`,
            choices: CHOICES,
            usual: lasting,
          };
        }),
        open: (password, choice) =>
          isLasting(choice)
            ? whileOn(closed(vaults.unlock(id, password, choice)))
            : Effect.fail(new PlaceClosed({ detail: "Say for how long it is to be open" })),
      },
      writing: {
        isAllowed: Effect.zipWith(
          vaults.list,
          turnedOff.has(id),
          (all, off) => !off && all.find((one) => one.id === id)?.mayWrite === true,
        ),
        add: (credential) => whileOn(closed(vaults.keep(id, credential))),
        change: (ref, password) => whileOn(closed(vaults.setPassword(id, ref, password))),
        keepPasskey: (ref, passkey) => whileOn(closed(vaults.keepPasskey(id, ref, passkey))),
      },
    };
  };
  const plugin = yield* Effect.context<PasswordPlaces | Self>();
  const hold = (vault: Vault) =>
    Effect.scoped(Effect.andThen(PasswordPlaces.put(placeOf(vault)), Effect.never)).pipe(Effect.provideContext(plugin));
  const fit = Effect.gen(function* () {
    const all = yield* vaults.list;
    for (const vault of all) {
      if (!(yield* FiberMap.has(there, vault.id))) {
        yield* FiberMap.run(there, vault.id, hold(vault));
      }
    }
    for (const [id] of there) {
      if (!all.some((vault) => vault.id === id)) {
        yield* FiberMap.remove(there, id);
        yield* places.changed;
      }
    }
  });
  yield* throughOutages(Effect.andThen(vaults.lockOver, fit)).pipe(
    passingOver("Vaults were not looked at"),
    Effect.repeat(Schedule.spaced(LOOKS_AGAIN)),
    Effect.forkScoped,
  );
  const syncAll = Effect.flatMap(vaults.list, (all) =>
    Effect.forEach(
      all.filter(({ isOpen, isChosen }) => isOpen && isChosen),
      ({ id }) => Effect.flatMap(turnedOff.has(id), (off) => (off ? Effect.void : Effect.ignore(vaults.sync(id)))),
      { discard: true },
    ),
  );
  yield* throughOutages(syncAll).pipe(
    passingOver("Vaults were not synced"),
    Effect.delay(SYNCS),
    Effect.forever,
    Effect.forkScoped,
  );
  yield* turnedOff.changes.pipe(
    Stream.runForEach(() => places.changed),
    Effect.forkScoped,
  );
  return VaultPlaces.of({ fit });
});

export const VaultPlacesLive = Layer.effect(VaultPlaces, makePlaces());
