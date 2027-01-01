import { credentialRefOf } from "@loft/domain/Credential";
import { WebSite } from "@loft/domain/Site";
import { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { Credentials } from "../src/credentials/Credentials.ts";
import { CredentialStore } from "../src/credentials/CredentialStore.ts";
import { CredentialUses } from "../src/credentials/CredentialUses.ts";
import type { CredentialValue } from "../src/credentials/value.ts";
import { credentialPlace } from "../src/secrets/places.ts";
import { Secrets } from "../src/secrets/Secrets.ts";
import { credentialsHere } from "./support/kits/credentialsHere.ts";

const SEED = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const ZONE = ZoneId.make("0198c0de-0000-7000-8000-000000000001");
const PASSKEY = {
  credentialId: "dGlkZQ",
  rpId: "shop.example.com",
  userHandle: "bWlyYQ",
  userName: "mira",
  privateKey: Redacted.make("a2V5LW9mLXRoZS1zaG9w"),
  counter: 0,
  createdAt: 1_760_000_000_000,
};

const named = (name: string) => ({ ref: credentialRefOf(name), description: "", zones: NO_ZONE }) as const;
const secret = (value: string): CredentialValue => ({ _tag: "Secret", value: Redacted.make(value) });
const login = (username: string, password: string): CredentialValue => ({
  _tag: "Login",
  username,
  password: Redacted.make(password),
});
const textOf = (bytes: Uint8Array | null | undefined) => new TextDecoder().decode(bytes ?? new Uint8Array());

layer(credentialsHere({ zones: new Set([ZONE]) }))("credentials", (it) => {
  it.effect("seals values, and opens none that was moved to another row or is said to be of another kind", () =>
    Effect.gen(function* () {
      const [credentials, store] = [yield* Credentials, yield* CredentialStore];
      const [one, two, shop] = [named("sealed-one"), named("sealed-two"), named("sealed-shop")];
      yield* credentials.create(one, secret("at-rest-value-42"));
      yield* credentials.create(two, secret("another-value"));
      yield* credentials.create(shop, login("mira", "p-p-p-p"));
      const kept = yield* Effect.flatMap(store.get(one.ref), Effect.fromNullishOr);
      expect(textOf(kept.sealed)).not.toContain("at-rest-value");
      expect(yield* credentials.read(one.ref)).toEqual(secret("at-rest-value-42"));

      yield* store.change({ ...two, value: { ...kept, madeAs: null } });
      const password = yield* Effect.flatMap(store.get(shop.ref), Effect.fromNullishOr);
      yield* store.change({ ...shop, value: { ...password, kind: "secret", madeAs: null } });
      for (const { ref } of [two, shop]) {
        expect(yield* Effect.flip(credentials.read(ref))).toMatchObject({ _tag: "StoreUnavailable" });
      }
    }),
  );

  it.effect("seals what a login has beside its password, each for its own place", () =>
    Effect.gen(function* () {
      const [credentials, store] = [yield* Credentials, yield* CredentialStore];
      const [mine, other] = [named("beside-mine"), named("beside-other")];
      const more = { code: Redacted.make(SEED), passkey: PASSKEY };
      yield* credentials.create({ ...mine, login: more }, login("mira", "the-first-one"));
      yield* credentials.write(mine, login("mira", "the-second-one"));
      yield* credentials.create(other, login("vera", "hers"));
      const { code, passkey, previous } = yield* Effect.flatMap(store.login(mine.ref), Effect.fromNullishOr);
      expect(textOf(code)).not.toContain(SEED);
      expect(textOf(passkey)).not.toContain(Redacted.value(PASSKEY.privateKey));
      expect(textOf(previous)).not.toContain("the-first-one");

      yield* store.keepLogin(other.ref, {
        code,
        passkey: passkey && { sealed: passkey, createdAt: PASSKEY.createdAt },
      });
      yield* store.keepPrevious(other.ref, previous ?? new Uint8Array());
      const refused = [
        yield* Effect.flip(credentials.codeNow(other.ref)),
        yield* Effect.flip(credentials.passkey(other.ref)),
        yield* Effect.flip(credentials.previous(other.ref)),
      ];
      expect(refused.map(({ _tag }) => _tag)).toEqual(["StoreUnavailable", "StoreUnavailable", "StoreUnavailable"]);
    }),
  );

  it.effect("says of a value that only a later version can read that it cannot be read", () =>
    Effect.gen(function* () {
      const [credentials, store, secrets] = [yield* Credentials, yield* CredentialStore, yield* Secrets];
      const later = named("of-later");
      yield* credentials.create(later, secret("known"));
      const sealed = yield* secrets.seal(Redacted.make(`{"_tag":"Later"}`), credentialPlace(later.ref, "secret"));
      yield* store.replace(later.ref, sealed);
      expect(yield* Effect.flip(credentials.read(later.ref))).toMatchObject({
        _tag: "StoreUnavailable",
        detail: expect.stringContaining("This version of Loft can't read"),
      });
      // It can be written anew all the same.
      yield* credentials.write(later, login("mira", "anew"));
      expect(yield* credentials.read(later.ref)).toEqual(login("mira", "anew"));
    }),
  );

  it.effect("never keeps one over another that has its name", () =>
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const first = named("only-one");
      yield* credentials.create(first, secret("the first"));
      expect(yield* Effect.flip(credentials.create(first, secret("another")))).toMatchObject({
        reason: { _tag: "NameTaken" },
      });
      const beside = [
        yield* credentials.put(null, first, secret("the second")),
        yield* credentials.put(null, first, secret("the third")),
      ];
      expect(beside).toEqual(["loft/only-one-2", "loft/only-one-3"]);
      expect(yield* Effect.forEach([first.ref, ...beside], credentials.read)).toEqual(
        ["the first", "the second", "the third"].map(secret),
      );
    }),
  );

  it.effect("writes over the one that is meant, and makes it anew where that is gone", () =>
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const [gone, wanted] = [named("meant-gone"), named("meant")];
      // Changing one does not make it.
      expect(yield* Effect.flip(credentials.write(gone, secret("lost")))).toMatchObject({ entity: "Credential" });
      expect(yield* credentials.put(gone.ref, wanted, secret("made anew"))).toBe(wanted.ref);
      expect(yield* credentials.put(wanted.ref, named("another-name"), secret("written over"))).toBe(wanted.ref);
      expect(yield* credentials.read(wanted.ref)).toEqual(secret("written over"));
      const nowhere = { ...wanted, zones: onlyIn(ZoneId.make("0198c0de-0000-7000-8000-000000000002")) };
      expect(yield* Effect.flip(credentials.put(wanted.ref, nowhere, secret("no")))).toMatchObject({ entity: "Zone" });
    }),
  );

  it.effect("keeps the password from before another one for a month", () =>
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const shop = named("changed");
      const previous = Effect.map(credentials.previous(shop.ref), (one) => one && Redacted.value(one));
      yield* credentials.create(shop, login("mira", "the-first-one"));
      expect(yield* previous).toBeUndefined();
      yield* credentials.write(shop, login("mira", "the-second-one"));
      // Another name alone is no other password.
      yield* credentials.write(shop, login("mira-lind", "the-second-one"));
      yield* credentials.write({ ...shop, login: { username: "lind" } }, undefined);
      expect(yield* credentials.read(shop.ref)).toEqual(login("lind", "the-second-one"));
      expect(yield* previous).toBe("the-first-one");
      yield* TestClock.adjust("29 days");
      yield* credentials.forgetPrevious;
      expect(yield* previous).toBe("the-first-one");
      yield* TestClock.adjust("2 days");
      expect(yield* previous).toBeUndefined();
    }),
  );

  it.effect("keeps no password from before that was empty, as of one that signs in by its passkey", () =>
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const bank = named("by-passkey");
      yield* credentials.create(bank, login("mira", ""));
      yield* credentials.write(bank, login("mira", "the-first-one"));
      expect(yield* credentials.previous(bank.ref)).toBeUndefined();
    }),
  );

  it.effect("changes of a login only what is said", () =>
    Effect.gen(function* () {
      const credentials = yield* Credentials;
      const shop = named("said");
      const site = { _tag: "Web", address: WebSite.make("shop.example.com") } as const;
      const listed = Effect.map(credentials.list, (all) => all.find(({ ref }) => ref === shop.ref));
      const more = { sites: [site], code: Redacted.make(SEED) };
      yield* credentials.create({ ...shop, zones: onlyIn(ZONE), login: more }, login("mira", "hers"));
      yield* credentials.savePasskey(shop.ref, PASSKEY);
      expect(yield* listed).toMatchObject({
        kind: "login",
        zones: onlyIn(ZONE),
        sites: [site],
        hasCode: true,
        passkeyAt: PASSKEY.createdAt,
      });
      expect(yield* credentials.passkey(shop.ref)).toEqual(PASSKEY);
      // The key and the first moment of the examples in RFC 6238.
      yield* TestClock.setTime(59_000);
      const code = yield* Effect.flatMap(credentials.codeNow(shop.ref), Effect.fromNullishOr);
      expect(Redacted.value(code.code)).toBe("287082");

      yield* credentials.write({ ...shop, description: "Orders" }, undefined);
      expect(yield* listed).toMatchObject({ description: "Orders", zones: NO_ZONE, sites: [site], hasCode: true });
      yield* credentials.write({ ...shop, login: { sites: [], code: null, passkey: null } }, undefined);
      const after = yield* listed;
      expect(after?.sites).toEqual([]);
      expect([after?.hasCode, after?.passkeyAt]).toEqual([undefined, undefined]);
      expect([yield* credentials.codeNow(shop.ref), yield* credentials.passkey(shop.ref)]).toEqual([
        undefined,
        undefined,
      ]);
      expect(yield* credentials.read(shop.ref)).toEqual(login("mira", "hers"));
    }),
  );

  it.effect("forgets with one what it was used for, as another may get its name", () =>
    Effect.gen(function* () {
      const [credentials, uses] = [yield* Credentials, yield* CredentialUses];
      const [mine, other] = [named("used-mine"), named("used-other")];
      yield* credentials.create(mine, secret("mine"));
      yield* uses.record(mine.ref, { by: "command" });
      yield* uses.record(other.ref, { by: "command" });
      yield* credentials.remove(mine.ref);
      expect(yield* Effect.flip(credentials.read(mine.ref))).toMatchObject({ _tag: "NotFound" });
      const left = yield* uses.all;
      expect([left.has(mine.ref), left.has(other.ref)]).toEqual([false, true]);
    }),
  );
});
