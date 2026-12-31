import { StoreName } from "@loft/domain/Credential";
import type { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { VaultId } from "../src/Vault.ts";
import type { Lasting, Part } from "../src/Vault.ts";
import { VaultStore } from "../src/server/VaultStore.ts";

/** What tests do to vaults beside their store, wherever they are kept. */
export class VaultGround extends Context.Service<
  VaultGround,
  {
    /** The time goes by for which a person has opened it, if that has an end. */
    readonly end: (id: VaultId) => Effect.Effect<void>;
    readonly zone: Effect.Effect<ZoneId>;
  }
>()("@loft/plugin-bitwarden/test/VaultGround") {}

const bytes = (...all: ReadonlyArray<number>) => Uint8Array.from(all);
const AGENTS: Part = { kind: "folder", id: "agents", name: "Agents" };

/** A new one that is open, and says how it is listed. */
export const added = Effect.fnUntraced(function* (lasting: Lasting = "hours") {
  const store = yield* VaultStore;
  const zones = onlyIn(yield* (yield* VaultGround).zone);
  const id = VaultId.make(crypto.randomUUID());
  const name = StoreName.make(`bitwarden-${id.slice(0, 8)}`);
  const vault = { id, name, address: "https://vault.harbour.example", email: "mira@harbour.example" };
  yield* store.add({ ...vault, zones, lasting, session: bytes(1, 2) });
  return {
    store,
    id,
    vault,
    zones,
    listed: Effect.map(store.list, (all) => all.find((one) => one.id === id)),
  };
});

/** What a store of vaults promises, of whichever kind it is. */
export const vaultStoreContract = <E>(where: Layer.Layer<VaultGround | VaultStore, E>) => {
  layer(where)("a store of vaults", (it) => {
    it.effect("has a new one open, with nothing chosen of it", () =>
      Effect.gen(function* () {
        const { store, id, vault, zones, listed } = yield* added();
        expect(yield* listed).toEqual({
          ...vault,
          zones,
          lasting: "hours",
          part: null,
          isChosen: false,
          mayWrite: false,
          isOpen: true,
          until: expect.any(Number),
          logins: 0,
          problem: null,
        });
        expect(yield* store.sessionOf(id)).toEqual(bytes(1, 2));
        expect(yield* (yield* added("always")).listed).toMatchObject({ isOpen: true, until: null });
      }),
    );

    it.effect("lists the oldest first, and none by the name of another", () =>
      Effect.gen(function* () {
        const [one, other] = [yield* added(), yield* added()];
        const ids = (yield* one.store.list).map(({ id }) => id).filter((id) => [one.id, other.id].includes(id));
        expect(ids).toEqual([one.id, other.id]);
        const twice = { ...one.vault, id: VaultId.make(crypto.randomUUID()), zones: NO_ZONE, session: bytes(3) };
        expect((yield* Effect.exit(one.store.add({ ...twice, lasting: "day" })))._tag).toBe("Failure");
      }),
    );

    it.effect("is locked by hand, and opened for as long as was said the last time", () =>
      Effect.gen(function* () {
        const { store, id, listed } = yield* added();
        yield* store.lock(id);
        expect(yield* store.sessionOf(id)).toBeUndefined();
        expect(yield* listed).toMatchObject({ isOpen: false, until: null, lasting: "hours" });
        yield* store.unlock(id, bytes(9), "always");
        expect(yield* store.sessionOf(id)).toEqual(bytes(9));
        expect(yield* listed).toMatchObject({ isOpen: true, until: null, lasting: "always" });
      }),
    );

    it.effect("is locked as soon as its time is over, which is told once", () =>
      Effect.gen(function* () {
        const [{ store, id, listed }, always] = [yield* added(), yield* added("always")];
        expect(yield* store.lockOver).not.toContain(id);
        const { end } = yield* VaultGround;
        yield* end(id);
        yield* end(always.id);
        expect(yield* listed).toMatchObject({ isOpen: false, until: null });
        expect(yield* store.sessionOf(id)).toBeUndefined();
        const over = yield* store.lockOver;
        expect([over.includes(id), over.includes(always.id)]).toEqual([true, false]);
        expect(yield* store.lockOver).not.toContain(id);
        expect(yield* always.listed).toMatchObject({ isOpen: true });
      }),
    );

    it.effect("knows which part of a vault was chosen, also that it is all of it", () =>
      Effect.gen(function* () {
        const { store, id, listed } = yield* added();
        expect(yield* store.holdsPart(id, null)).toBe(true);
        yield* store.change({ id, part: AGENTS, mayWrite: true, zones: NO_ZONE });
        expect(yield* listed).toMatchObject({ part: AGENTS, isChosen: true, mayWrite: true, zones: NO_ZONE });
        const besides = { _tag: "All" as const, except: [yield* (yield* VaultGround).zone] };
        yield* store.change({ id, part: AGENTS, mayWrite: true, zones: besides });
        expect((yield* listed)?.zones).toEqual(besides);
        expect([
          yield* store.holdsPart(id, { ...AGENTS, name: "Robots" }),
          yield* store.holdsPart(id, { ...AGENTS, kind: "collection" }),
          yield* store.holdsPart(id, { ...AGENTS, id: "others" }),
          yield* store.holdsPart(id, null),
          yield* store.holdsPart(VaultId.make(crypto.randomUUID()), null),
        ]).toEqual([true, false, false, false, false]);
      }),
    );

    it.effect("notes a problem, and that it is over", () =>
      Effect.gen(function* () {
        const { store, id, listed } = yield* added();
        yield* store.noteProblem(id, "It did not answer");
        expect((yield* listed)?.problem).toBe("It did not answer");
        yield* store.noteProblem(id, null);
        expect((yield* listed)?.problem).toBeNull();
      }),
    );

    it.effect("has logins by their names, each of which stays as what is known of it changes", () =>
      Effect.gen(function* () {
        const [{ store, id, listed }, other] = [yield* added(), yield* added()];
        yield* store.putLogin(id, { itemId: "2", name: "registry", known: bytes(2) });
        yield* store.putLogin(id, { itemId: "1", name: "figma", known: bytes(1) });
        yield* store.putLogin(other.id, { itemId: "1", name: "figma", known: bytes(7) });
        yield* store.putLogin(id, { itemId: "1", name: "design", known: bytes(3) });
        expect(yield* store.loginsOf(id)).toEqual([
          { itemId: "1", name: "figma", known: bytes(3) },
          { itemId: "2", name: "registry", known: bytes(2) },
        ]);
        expect((yield* listed)?.logins).toBe(2);
        const taken = { itemId: "3", name: "figma", known: bytes(4) };
        expect((yield* Effect.exit(store.putLogin(id, taken)))._tag).toBe("Failure");

        yield* store.keepLogins(id, ["2", "9"]);
        expect((yield* store.loginsOf(id)).map(({ name }) => name)).toEqual(["registry"]);
        yield* store.keepLogins(id, []);
        expect(yield* store.loginsOf(id)).toEqual([]);
        expect(yield* store.loginsOf(other.id)).toHaveLength(1);
      }),
    );

    it.effect("is gone with its logins once it is removed, and says whether it was there", () =>
      Effect.gen(function* () {
        const { store, id, listed } = yield* added();
        yield* store.putLogin(id, { itemId: "1", name: "figma", known: bytes(1) });
        expect([yield* store.remove(id), yield* store.remove(id)]).toEqual([true, false]);
        expect(yield* listed).toBeUndefined();
        expect(yield* store.loginsOf(id)).toEqual([]);
        expect(yield* store.sessionOf(id)).toBeUndefined();
      }),
    );
  });
};
