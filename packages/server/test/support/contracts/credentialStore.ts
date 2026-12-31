import { CredentialRef, credentialRefOf } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import { WebSite } from "@loft/domain/Site";
import type { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { CredentialStore } from "../../../src/credentials/CredentialStore.ts";
import type { AddedCredential } from "../../../src/credentials/CredentialStore.ts";

/** What credentials are about, wherever they are kept. */
export class CredentialGround extends Context.Service<
  CredentialGround,
  {
    readonly zone: Effect.Effect<ZoneId>;
    readonly thread: Effect.Effect<ThreadId>;
    readonly project: Effect.Effect<ProjectId>;
    /** Whoever renews it now has taken too long. */
    readonly endTurn: (ref: CredentialRef) => Effect.Effect<void>;
    /** The time goes by for which its password from before is kept. */
    readonly endPrevious: (ref: CredentialRef) => Effect.Effect<void>;
  }
>()("@loft/server/test/CredentialGround") {}

const bytes = (...all: ReadonlyArray<number>) => Uint8Array.from(all);
/** A new one, and how it is listed. */
export const added = Effect.fnUntraced(function* (more: Partial<AddedCredential> = {}) {
  const store = yield* CredentialStore;
  const ref = credentialRefOf(`c-${crypto.randomUUID()}`);
  const credential = {
    ref,
    kind: "login",
    description: "Of the pier",
    zones: NO_ZONE,
    threadId: null,
    madeAs: null,
  } as const;
  expect(yield* store.add({ ...credential, sealed: bytes(1), ...more })).toBe(true);
  return { store, ref, listed: Effect.map(store.list, (all) => all.find((one) => one.ref === ref)) };
});

/** What a store of credentials promises, of whichever kind it is. */
export const credentialStoreContract = <E>(where: Layer.Layer<CredentialGround | CredentialStore, E>) => {
  layer(where)("a store of credentials", (it) => {
    it.effect("has what was said of a new one, and lists it by its name", () =>
      Effect.gen(function* () {
        const ground = yield* CredentialGround;
        const [zoneId, threadId, madeAs] = [yield* ground.zone, yield* ground.thread, crypto.randomUUID()];
        const { store, ref, listed } = yield* added({ zones: onlyIn(zoneId, zoneId), threadId, madeAs });
        expect(yield* listed).toEqual({
          ref,
          kind: "login",
          description: "Of the pier",
          zones: onlyIn(zoneId),
          threadId,
          projectId: null,
          madeAs,
          createdAt: expect.any(Number),
          changedAt: null,
          notRenewed: null,
          sites: [],
          hasCode: false,
          previousAt: null,
          passkeyAt: null,
        });
        expect(yield* store.get(ref)).toEqual({ kind: "login", sealed: bytes(1) });
        expect(yield* store.login(ref)).toBeUndefined();
        const other = yield* added();
        const refs = (yield* store.list).map((one) => one.ref).filter((one) => [ref, other.ref].includes(one));
        expect(refs).toEqual([ref, other.ref].toSorted());
        yield* store.keepFor(ref, {});
        expect((yield* listed)?.threadId).toBeNull();
        yield* store.keepFor(ref, { threadId });
        expect((yield* listed)?.threadId).toBe(threadId);
        const projectId = yield* ground.project;
        yield* store.keepFor(ref, { projectId });
        expect(yield* listed).toMatchObject({ threadId: null, projectId });
      }),
    );

    it.effect("has one in all zones but for those that are named, and then only in some again", () =>
      Effect.gen(function* () {
        const zoneId = yield* (yield* CredentialGround).zone;
        const { store, ref, listed } = yield* added({ zones: { _tag: "All", except: [zoneId] } });
        const besides = yield* listed;
        yield* store.change({ ref, description: "", zones: ALL_ZONES });
        const everywhere = yield* listed;
        yield* store.change({ ref, description: "", zones: onlyIn(zoneId) });
        expect(besides?.zones).toEqual({ _tag: "All", except: [zoneId] });
        expect(everywhere?.zones).toEqual(ALL_ZONES);
        expect((yield* listed)?.zones).toEqual(onlyIn(zoneId));
      }),
    );

    it.effect("never writes a new one over another, nor changes one that is not there", () =>
      Effect.gen(function* () {
        const { store, ref, listed } = yield* added();
        const again = { ref, kind: "secret", description: "", zones: NO_ZONE, threadId: null, madeAs: null } as const;
        expect(yield* store.add({ ...again, sealed: bytes(2) })).toBe(false);
        expect(yield* store.get(ref)).toEqual({ kind: "login", sealed: bytes(1) });
        expect((yield* listed)?.description).toBe("Of the pier");
        const nowhere = credentialRefOf(`c-${crypto.randomUUID()}`);
        expect(yield* store.change({ ref: nowhere, description: "", zones: NO_ZONE })).toBe(false);
        expect([yield* store.get(nowhere), yield* store.held(nowhere), yield* store.claim(nowhere)]).toEqual([
          undefined,
          undefined,
          undefined,
        ]);
      }),
    );

    it.effect("moves one to another name with all it has, and never over another", () =>
      Effect.gen(function* () {
        const ground = yield* CredentialGround;
        const madeAs = crypto.randomUUID();
        const site = { _tag: "Web", address: WebSite.make("shop.example.com") } as const;
        const { store, ref, listed } = yield* added({ madeAs, threadId: yield* ground.thread });
        yield* store.keepLogin(ref, { sites: [site], code: bytes(2), passkey: { sealed: bytes(3), createdAt: 7 } });
        yield* store.keepPrevious(ref, bytes(4));
        const before = yield* listed;
        const to = credentialRefOf(`c-${crypto.randomUUID()}~1`);
        const projectId = yield* ground.project;
        const login = { code: bytes(12), passkey: bytes(13), previous: bytes(14) };
        const moved = { to, projectId, sealed: bytes(11), login };
        const other = yield* added();
        expect(yield* store.move(ref, { ...moved, to: other.ref })).toBe(false);
        expect(yield* store.get(other.ref)).toEqual({ kind: "login", sealed: bytes(1) });
        expect(yield* listed).toEqual(before);

        expect(yield* store.move(ref, moved)).toBe(true);
        expect(yield* listed).toBeUndefined();
        const now = (yield* store.list).find((one) => one.ref === to);
        expect(now).toEqual({ ...before, ref: to, threadId: null, projectId });
        expect(yield* store.get(to)).toEqual({ kind: "login", sealed: bytes(11) });
        expect(yield* store.login(to)).toEqual(login);
        expect(yield* store.move(ref, moved)).toBe(false);
      }),
    );

    it.effect("has nothing of another place, whose names may end the same", () =>
      Effect.gen(function* () {
        const { store, ref } = yield* added();
        // As long as Loft's own, so that a name cut out of it by length would be the same.
        const stranger = CredentialRef.make(ref.replace("loft/", "abcd/"));
        expect(yield* store.get(stranger)).toBeUndefined();
        yield* store.remove(stranger);
        expect(yield* store.get(ref)).toEqual({ kind: "login", sealed: bytes(1) });
      }),
    );

    it.effect("says which zone is not there, of a new one and of one that is changed", () =>
      Effect.gen(function* () {
        const { store, ref } = yield* added();
        const gone = ZoneId.make(crypto.randomUUID());
        const zone = { _tag: "NotFound", entity: "Zone", id: gone };
        expect(yield* Effect.flip(store.change({ ref, description: "", zones: onlyIn(gone) }))).toMatchObject(zone);
        const fresh = { kind: "secret", description: "", threadId: null, madeAs: null, sealed: bytes(1) } as const;
        const wanted = { ...fresh, ref: credentialRefOf(`c-${crypto.randomUUID()}`), zones: onlyIn(gone) };
        expect(yield* Effect.flip(store.add(wanted))).toMatchObject(zone);
      }),
    );

    it.effect("keeps the value where only words and zones change, and ends a renewal with another value", () =>
      Effect.gen(function* () {
        const zoneId = yield* (yield* CredentialGround).zone;
        const madeAs = crypto.randomUUID();
        const { store, ref, listed } = yield* added({ madeAs, zones: onlyIn(zoneId) });
        yield* store.noteNotRenewed(ref, "The service was away");
        expect(yield* store.claim(ref)).toBeDefined();
        expect(yield* store.change({ ref, description: "New words", zones: NO_ZONE })).toBe(true);
        expect(yield* store.get(ref)).toEqual({ kind: "login", sealed: bytes(1) });
        expect(yield* listed).toMatchObject({
          description: "New words",
          zones: NO_ZONE,
          madeAs,
          notRenewed: "The service was away",
          changedAt: null,
        });
        expect(yield* store.claim(ref)).toBeUndefined();

        const value = { kind: "secret", sealed: bytes(5) } as const;
        yield* store.change({ ref, description: "", zones: NO_ZONE, value: { ...value, madeAs: null } });
        expect(yield* store.held(ref)).toEqual(value);
        expect(yield* listed).toMatchObject({
          kind: "secret",
          madeAs,
          notRenewed: null,
          changedAt: expect.any(Number),
        });
        expect(yield* store.claim(ref)).toBeDefined();
        const newer = crypto.randomUUID();
        yield* store.change({ ref, description: "", zones: NO_ZONE, value: { ...value, madeAs: newer } });
        expect((yield* listed)?.madeAs).toBe(newer);
      }),
    );

    it.effect("keeps of a login what is left out", () =>
      Effect.gen(function* () {
        const { store, ref, listed } = yield* added();
        const site = { _tag: "Web", address: WebSite.make("harbour.example") } as const;
        yield* store.keepLogin(ref, { sites: [site] });
        yield* store.keepLogin(ref, { code: bytes(2) });
        yield* store.keepLogin(ref, { passkey: { sealed: bytes(3), createdAt: 1_700_000_000_000 } });
        expect(yield* listed).toMatchObject({ sites: [site], hasCode: true, passkeyAt: 1_700_000_000_000 });
        expect(yield* store.login(ref)).toEqual({ code: bytes(2), passkey: bytes(3), previous: null });
        yield* store.keepLogin(ref, { code: null, passkey: null });
        expect(yield* listed).toMatchObject({ sites: [site], hasCode: false, passkeyAt: null });
      }),
    );

    it.effect("has the password from before for a while, and nothing of it then", () =>
      Effect.gen(function* () {
        const { endPrevious } = yield* CredentialGround;
        const [{ store, ref, listed }, later] = [yield* added(), yield* added()];
        yield* store.keepLogin(ref, { code: bytes(2) });
        yield* store.keepPrevious(ref, bytes(8));
        yield* store.keepPrevious(ref, bytes(9));
        yield* store.forgetPrevious;
        expect((yield* store.login(ref))?.previous).toEqual(bytes(9));
        expect((yield* listed)?.previousAt).toEqual(expect.any(Number));
        yield* endPrevious(ref);
        yield* later.store.keepPrevious(later.ref, bytes(7));
        expect((yield* listed)?.previousAt).toBeNull();
        expect(yield* store.login(ref)).toMatchObject({ previous: null, code: bytes(2) });
        yield* store.forgetPrevious;
        expect((yield* store.login(later.ref))?.previous).toEqual(bytes(7));
      }),
    );

    it.effect("gives the turn to renew to one at a time, until it is given back, over, or there is another token", () =>
      Effect.gen(function* () {
        const { endTurn } = yield* CredentialGround;
        const { store, ref, listed } = yield* added();
        const first = yield* Effect.flatMap(store.claim(ref), Effect.fromNullishOr);
        expect(yield* store.claim(ref)).toBeUndefined();
        yield* store.release(ref, crypto.randomUUID());
        expect(yield* store.claim(ref)).toBeUndefined();
        yield* store.release(ref, first);
        const second = yield* store.claim(ref);
        expect(second).toBeDefined();
        yield* endTurn(ref);
        const third = yield* store.claim(ref);
        expect([third === undefined, third === second]).toEqual([false, false]);
        yield* store.noteNotRenewed(ref, "The service was away");
        yield* store.replace(ref, bytes(6));
        expect(yield* store.get(ref)).toEqual({ kind: "login", sealed: bytes(6) });
        expect((yield* listed)?.notRenewed).toBeNull();
        expect(yield* store.claim(ref)).toBeDefined();
      }),
    );

    it.effect("is gone with all that it has, and its name is free", () =>
      Effect.gen(function* () {
        const { store, ref, listed } = yield* added();
        yield* store.keepLogin(ref, { code: bytes(2) });
        yield* store.remove(ref);
        yield* store.remove(ref);
        expect([yield* listed, yield* store.get(ref), yield* store.login(ref)]).toEqual([
          undefined,
          undefined,
          undefined,
        ]);
        yield* added({ ref });
        expect(yield* store.login(ref)).toBeUndefined();
      }),
    );
  });
};
