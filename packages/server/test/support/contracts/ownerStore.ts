import { PasskeyId, SessionId } from "@loft/domain/Auth";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { OwnerStore } from "../../../src/auth/OwnerStore.ts";
import type { NewSession } from "../../../src/auth/OwnerStore.ts";

const HOUR = 3_600_000;
const VISITOR = { address: "192.0.2.1", userAgent: "A browser", device: null };
const begun = Effect.fnUntraced(function* (lasts = HOUR, visitor: Omit<NewSession, "expiresAt" | "hash"> = VISITOR) {
  const store = yield* OwnerStore;
  const hash = crypto.randomUUID();
  const expiresAt = new Date((yield* Clock.currentTimeMillis) + lasts);
  yield* store.addSession({ ...visitor, hash, expiresAt });
  const found = yield* Effect.flatMap(
    store.session(hash, visitor.device === null ? "Browser" : "App"),
    Effect.fromNullishOr,
  );
  return { hash, id: found.id };
});
const added = Effect.fnUntraced(function* (counter: number) {
  const store = yield* OwnerStore;
  const credential = crypto.randomUUID();
  yield* store.addPasskey({ credential, name: "Key", host: "a.example", publicKey: Uint8Array.of(1, 2), counter });
  return { store, credential };
});

/** What a store of how the owner signs in promises, of whichever kind it is. */
export const ownerStoreContract = <E>(where: Layer.Layer<OwnerStore, E>) => {
  layer(where)("a store of how the owner signs in", (it) => {
    it.effect("has one password", () =>
      Effect.gen(function* () {
        const store = yield* OwnerStore;
        expect(yield* store.password).toBeUndefined();
        expect(yield* store.holdsPassword("one")).toBe(false);
        yield* store.setPassword("one");
        yield* store.setPassword("two");
        expect(yield* store.password).toBe("two");
        expect([yield* store.holdsPassword("one"), yield* store.holdsPassword("two")]).toEqual([false, true]);
      }),
    );

    it.effect("takes a challenge once, also of two that bring it at the same time", () =>
      Effect.gen(function* () {
        const store = yield* OwnerStore;
        const use = store.useChallenge(crypto.randomUUID(), (yield* Clock.currentTimeMillis) + HOUR);
        const both = yield* Effect.all([use, use], { concurrency: "unbounded" });
        expect(both.toSorted()).toEqual([false, true]);
      }),
    );

    it.effect("knows of developer mode only what somebody has said, and not before there is a password", () =>
      Effect.gen(function* () {
        const store = yield* OwnerStore;
        expect(yield* store.developerMode).toBeUndefined();
        yield* store.setPassword("one");
        expect(yield* store.developerMode).toBeUndefined();
        yield* store.setDeveloperMode(true);
        yield* store.setPassword("two");
        expect(yield* store.developerMode).toBe(true);
        yield* store.setDeveloperMode(false);
        expect(yield* store.developerMode).toBe(false);
      }),
    );

    it.effect("has a session until it is over or ended, and all but one ended at once", () =>
      Effect.gen(function* () {
        const store = yield* OwnerStore;
        yield* store.endSessions();
        const [short, mine, other] = [yield* begun(HOUR / 2), yield* begun(2 * HOUR), yield* begun(2 * HOUR)];
        expect(yield* store.sessions).toHaveLength(3);
        yield* TestClock.adjust("40 minutes");
        expect([yield* store.session(short.hash, "Browser"), yield* store.hasSession(short.id)]).toEqual([
          undefined,
          false,
        ]);
        expect(yield* store.hasSession(mine.id)).toBe(true);
        expect((yield* store.sessions).map(({ id }) => id).toSorted()).toEqual([mine.id, other.id].toSorted());
        const third = yield* begun();
        yield* store.endSession(third.id);
        expect(yield* store.session(third.hash, "Browser")).toBeUndefined();
        yield* store.endSessions(mine.id);
        expect((yield* store.sessions).map(({ id }) => id)).toEqual([mine.id]);
        yield* store.endSessions();
        expect(yield* store.sessions).toEqual([]);
        expect(yield* store.hasSession(SessionId.make(crypto.randomUUID()))).toBe(false);
      }),
    );

    it.effect("knows from where a session was last seen, to the minute, that one first", () =>
      Effect.gen(function* () {
        const store = yield* OwnerStore;
        yield* store.endSessions();
        const [one, other] = [
          yield* begun(),
          yield* begun(HOUR, { address: "192.0.2.9", userAgent: "Another", device: null }),
        ];
        expect(yield* store.session(one.hash, "Browser")).toEqual({
          id: one.id,
          isStale: false,
          expiresAt: expect.any(Number),
        });
        yield* TestClock.adjust("2 minutes");
        expect(yield* store.session(one.hash, "Browser")).toEqual({
          id: one.id,
          isStale: true,
          expiresAt: expect.any(Number),
        });
        yield* store.seeSession(one.id, { address: "192.0.2.7", userAgent: "The same" });
        expect(yield* store.session(one.hash, "Browser")).toEqual({
          id: one.id,
          isStale: false,
          expiresAt: expect.any(Number),
        });
        expect(yield* store.sessions).toMatchObject([
          { id: one.id, address: "192.0.2.7", userAgent: "The same" },
          { id: other.id, address: "192.0.2.9", userAgent: "Another" },
        ]);
        expect([yield* store.isSignedInAt("192.0.2.7"), yield* store.isSignedInAt(VISITOR.address)]).toEqual([
          true,
          false,
        ]);
        yield* TestClock.adjust("100 minutes");
        expect(yield* store.isSignedInAt("192.0.2.7")).toBe(false);
      }),
    );

    it.effect("has the session of an app under the name of its device, and for no browser", () =>
      Effect.gen(function* () {
        const store = yield* OwnerStore;
        yield* store.endSessions();
        const [browser, app] = [yield* begun(), yield* begun(HOUR, { ...VISITOR, device: "Kim's phone" })];
        expect([yield* store.session(app.hash, "Browser"), yield* store.session(browser.hash, "App")]).toEqual([
          undefined,
          undefined,
        ]);
        const devices = new Map((yield* store.sessions).map(({ id, device }) => [id, device]));
        expect([devices.get(browser.id), devices.get(app.id)]).toEqual([null, "Kim's phone"]);
      }),
    );

    it.effect("has a passkey for its host alone, until it is removed", () =>
      Effect.gen(function* () {
        const { store, credential } = yield* added(3);
        const second = yield* added(0);
        const key = yield* Effect.flatMap(store.passkey(credential, "a.example"), Effect.fromNullishOr);
        expect([[...key.publicKey], key.counter]).toEqual([[1, 2], 3]);
        expect(yield* store.passkey(credential, "b.example")).toBeUndefined();
        const all = yield* store.passkeys;
        expect(all.map((one) => one.credential)).toEqual([credential, second.credential]);
        expect(all[0]).toEqual({
          id: expect.any(String),
          credential,
          name: "Key",
          host: "a.example",
          createdAt: expect.any(Number),
          usedAt: null,
        });
        yield* store.removePasskey(all[0]?.id ?? PasskeyId.make("none"));
        expect(yield* store.passkey(credential, "a.example")).toBeUndefined();
        expect(yield* store.passkeys).toHaveLength(1);
      }),
    );

    it.effect("counts a passkey on and never back, and one that does not count stays at zero", () =>
      Effect.gen(function* () {
        const { store, credential } = yield* added(3);
        const counted = (counter: number) => store.countPasskey(credential, counter);
        expect([yield* counted(5), yield* counted(5), yield* counted(4), yield* counted(0)]).toEqual([
          true,
          false,
          false,
          false,
        ]);
        expect((yield* store.passkey(credential, "a.example"))?.counter).toBe(5);
        expect((yield* store.passkeys).find((one) => one.credential === credential)?.usedAt).toEqual(
          expect.any(Number),
        );
        const still = yield* added(0);
        expect([
          yield* store.countPasskey(still.credential, 0),
          yield* store.countPasskey(still.credential, 0),
        ]).toEqual([true, true]);
        expect(yield* store.countPasskey("nobody's", 9)).toBe(false);
      }),
    );
  });
};
