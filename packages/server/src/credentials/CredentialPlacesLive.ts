import { OWN_STORE, storeOf } from "@loft/domain/Credential";
import type { CredentialRef, StoreName } from "@loft/domain/Credential";
import { NotFound } from "@loft/domain/error";
import { isIn, NO_ZONE } from "@loft/domain/Zones";
import type { ZoneId } from "@loft/domain/Zone";
import type { Passkey } from "@loft/domain/Passkey";
import { PlaceClosed } from "@loft/plugin/server/PasswordPlaces";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { CredentialPlaces } from "./CredentialPlaces.ts";
import type { PlacedCredential, PlaceOfPlugin } from "./CredentialPlaces.ts";
import { Credentials } from "./Credentials.ts";
import { importKey } from "./sshKeys.ts";

const keptIn = ({ name, title, plugin, zones: open, credentials }: PlaceOfPlugin) =>
  Effect.zipWith(credentials, open, (all, zones) =>
    all.flatMap((one): ReadonlyArray<PlacedCredential> => {
      const { ref, description, folders = [], id, changedAt } = one;
      // One under another name would be asked for elsewhere, and may be what a rule allows there.
      if (storeOf(ref) !== name) {
        return [];
      }
      const known = {
        ref,
        description,
        zones,
        place: { title, plugin },
        folders,
        ...(id === undefined ? {} : { id }),
        ...(changedAt === undefined ? {} : { changedAt }),
      };
      if (one.kind === "ssh") {
        return [{ ...known, kind: one.kind, publicKey: one.publicKey }];
      }
      if (one.kind === "secret") {
        return [{ ...known, kind: one.kind }];
      }
      const { kind, username, sites, hasCode, passkeyAt } = one;
      return [
        {
          ...known,
          kind,
          username,
          sites,
          ...(hasCode ? { hasCode } : {}),
          ...(passkeyAt === undefined ? {} : { passkeyAt }),
        },
      ];
    }),
  );

export const makeCredentialPlaces = Effect.fn("makeCredentialPlaces")(function* () {
  const credentials = yield* Credentials;
  const places = new Map<StoreName, PlaceOfPlugin>();

  const placed = Effect.suspend(() => Effect.forEach([...places.values()], keptIn)).pipe(
    Effect.map((all) => all.flat()),
  );

  /** The place that has it, if that is none of Loft's own. */
  const placeOf = (ref: CredentialRef) => places.get(storeOf(ref));

  const register = Effect.fn("CredentialPlaces.register")((place: PlaceOfPlugin) =>
    place.name === OWN_STORE || places.has(place.name)
      ? Effect.die(new Error(`There is a place for passwords called ${place.name} already`))
      : Effect.acquireRelease(
          Effect.sync(() => {
            places.set(place.name, place);
          }),
          () => Effect.sync(() => places.delete(place.name)),
        ),
  );

  const all = Effect.zipWith(credentials.list, placed, (own, others) => [
    ...own.map((one) => Object.assign({ identity: String(one.createdAt) }, one)),
    ...others.map(({ id = "", changedAt = null, ...one }) =>
      Object.assign({ threadId: null, identity: id, changedAt }, one),
    ),
  ]);

  const placeInPlaces = (name: StoreName) => places.get(name);

  const ofZone = Effect.fn("CredentialPlaces.ofZone")(function* (id: ZoneId) {
    const found = yield* Effect.forEach([...places.values()], ({ name, title, zones: open, writing }) =>
      Effect.map(Effect.all([open, writing?.isAllowed ?? Effect.succeed(false)]), ([zones, isWritable]) =>
        isIn(zones, id) ? [{ name, title, isWritable }] : [],
      ),
    );
    return found.flat();
  });

  const writable = Effect.fn("CredentialPlaces.writable")(function* (id?: ZoneId) {
    const found = yield* Effect.forEach([...places.values()], ({ writing, ...place }) =>
      writing === undefined
        ? Effect.succeed([])
        : Effect.map(Effect.all([writing.isAllowed, place.zones]), ([isAllowed, zones]) =>
            isAllowed && (id === undefined || isIn(zones, id)) ? [{ ...place, writing }] : [],
          ),
    );
    return found.flat();
  });

  const current = Effect.fn("CredentialPlaces.current")(function* (ref: CredentialRef) {
    const place = placeOf(ref);
    if (place !== undefined) {
      const opened = yield* place.open(ref);
      if (opened._tag === "Login") {
        return { _tag: opened._tag, username: opened.username, password: opened.password };
      }
      if (opened._tag === "Secret") {
        return opened;
      }
      const key = importKey(Redacted.value(opened.privateKey), ref);
      return key instanceof Error ? yield* new PlaceClosed({ detail: `${ref} cannot be used: ${key.message}` }) : key;
    }
    return storeOf(ref) === OWN_STORE
      ? yield* credentials.current(ref)
      : yield* new NotFound({ entity: "Credential", id: ref });
  });

  const passkeyInPlaces = Effect.fn("CredentialPlaces.passkey")(function* (ref: CredentialRef) {
    const place = placeOf(ref);
    if (place === undefined) {
      return yield* credentials.passkey(ref);
    }
    const opened = yield* place.open(ref);
    return opened._tag === "Login" ? opened.passkey : undefined;
  });

  const keepPasskey = Effect.fn("CredentialPlaces.keepPasskey")(function* (ref: CredentialRef, passkey: Passkey) {
    const place = placeOf(ref);
    if (place === undefined) {
      return yield* credentials.savePasskey(ref, passkey);
    }
    return yield* place.writing !== undefined && (yield* place.writing.isAllowed)
      ? place.writing.keepPasskey(ref, passkey)
      : new PlaceClosed({ detail: `Loft may only read ${ref}` });
  });

  const changePassword = Effect.fn("CredentialPlaces.changePassword")(function* (
    ref: CredentialRef,
    password: Redacted.Redacted,
  ) {
    const place = placeOf(ref);
    if (place !== undefined) {
      return yield* place.writing !== undefined && (yield* place.writing.isAllowed)
        ? place.writing.change(ref, password)
        : new PlaceClosed({ detail: `Loft may only read ${ref}` });
    }
    const value = yield* credentials.read(ref);
    if (value._tag !== "Login") {
      return yield* new NotFound({ entity: "Credential", id: ref });
    }
    const { description = "", zones = NO_ZONE } = (yield* credentials.list).find((one) => one.ref === ref) ?? {};
    return yield* credentials.write({ ref, description, zones }, { ...value, password });
  });

  const codeNow = Effect.fn("CredentialPlaces.codeNow")(function* (ref: CredentialRef) {
    const place = placeOf(ref);
    if (place !== undefined) {
      return yield* place.codeNow(ref);
    }
    return storeOf(ref) === OWN_STORE
      ? yield* credentials.codeNow(ref)
      : yield* new PlaceClosed({ detail: `The plugin that stores ${ref} isn't available now` });
  });

  return CredentialPlaces.of({
    register,
    placed,
    all,
    place: placeInPlaces,
    ofZone,
    writable,
    current,
    passkey: passkeyInPlaces,
    keepPasskey,
    changePassword,
    codeNow,
  });
});

export const CredentialPlacesLive = Layer.effect(CredentialPlaces, makeCredentialPlaces());
