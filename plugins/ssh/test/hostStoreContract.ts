import { expect, layer } from "@effect/vitest";
import { TerminalId } from "@loft/domain/Terminal";
import type { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { HostId } from "../src/Host.ts";
import { HostStore } from "../src/server/HostStore.ts";
import type { StoredHost } from "../src/server/HostStore.ts";

/** What hosts are in, wherever that is kept. */
export class HostGround extends Context.Service<HostGround, { readonly zone: Effect.Effect<ZoneId> }>()(
  "@loft/plugin-ssh/test/HostGround",
) {}

export const hostIn = Effect.fnUntraced(function* (more: Partial<StoredHost> = {}) {
  const id = HostId.make(crypto.randomUUID());
  const zones = more.zones ?? onlyIn(yield* (yield* HostGround).zone);
  return {
    id,
    name: `web-${id}`,
    address: "10.0.4.11",
    port: 22,
    user: "deploy",
    credential: null,
    jumpIds: [],
    group: "Production",
    about: "Serves tides.example",
    key: null,
    ...more,
    zones,
  } satisfies StoredHost;
});
/** In the year 2100. */
const FAR_AWAY = 4_102_444_800_000;
const terminal = () => TerminalId.make(crypto.randomUUID());

/** What `HostStore` promises, whatever is behind it. */
export const hostStoreContract = <E>(store: Layer.Layer<HostStore | HostGround, E>) => {
  layer(store)("hosts that are kept", (it) => {
    it.effect("has one as it was said last, and its key only by a word of its own", () =>
      Effect.gen(function* () {
        const { all, put, trust, rename } = yield* HostStore;
        const bastion = yield* hostIn();
        const gate = yield* hostIn();
        const web = yield* hostIn({ jumpIds: [bastion.id] });
        yield* put(bastion);
        yield* put(gate);
        yield* put(web);
        yield* trust(web.id, "ssh-ed25519 AAAA");
        const changed = { ...web, port: 2222, group: null, zones: NO_ZONE, jumpIds: [gate.id, bastion.id] };
        yield* put(changed);
        yield* rename(web.id, `other-${web.id}`);
        const found = new Map((yield* all).map((host) => [host.id, host]));
        expect(found.get(bastion.id)).toEqual(bastion);
        expect(found.get(web.id)).toEqual({ ...changed, name: `other-${web.id}`, key: "ssh-ed25519 AAAA" });
      }),
    );

    it.effect("has one in all zones but for those that are named", () =>
      Effect.gen(function* () {
        const { all, put } = yield* HostStore;
        const zoneId = yield* (yield* HostGround).zone;
        const host = yield* hostIn({ zones: { _tag: "All", except: [zoneId] } });
        const zones = Effect.map(all, (hosts) => hosts.find(({ id }) => id === host.id)?.zones);
        yield* put(host);
        expect(yield* zones).toEqual(host.zones);
        yield* put({ ...host, zones: ALL_ZONES });
        expect(yield* zones).toEqual(ALL_ZONES);
      }),
    );

    it.effect("has no two whose names differ only in capitals", () =>
      Effect.gen(function* () {
        const { put } = yield* HostStore;
        const web = yield* hostIn();
        yield* put(web);
        const again = Effect.flatMap(hostIn({ name: web.name.toUpperCase() }), put);
        expect((yield* Effect.exit(again))._tag).toBe("Failure");
      }),
    );

    it.effect("takes one that is removed from the ways to others, which keep the rest in its order", () =>
      Effect.gen(function* () {
        const { all, put, remove } = yield* HostStore;
        const [one, two, three] = [yield* hostIn(), yield* hostIn(), yield* hostIn()];
        const web = yield* hostIn({ jumpIds: [three.id, one.id, two.id] });
        const db = yield* hostIn({ jumpIds: [two.id] });
        yield* Effect.forEach([one, two, three, web, db], put);
        const ways = Effect.map(all, (hosts) =>
          [web, db].map(({ id }) => hosts.find((host) => host.id === id)?.jumpIds),
        );
        expect(yield* ways).toEqual([[three.id, one.id, two.id], [two.id]]);
        yield* remove(two.id);
        expect(yield* ways).toEqual([[three.id, one.id], []]);
        yield* remove(three.id);
        yield* remove(web.id);
        expect((yield* all).some(({ id }) => id === one.id)).toBe(true);
      }),
    );

    it.effect("has one shell for a tab and one for a page, and none of a host that is gone", () =>
      Effect.gen(function* () {
        const { open, pageOf, put, remove, shell, shellsOf } = yield* HostStore;
        const host = yield* hostIn();
        yield* put(host);
        const [tab, page] = [crypto.randomUUID(), crypto.randomUUID()];
        const [first, second] = [terminal(), terminal()];
        const ofTab = { id: tab, hostId: host.id, terminalId: first, isPage: false };
        const ofPage = { id: page, hostId: host.id, terminalId: first, isPage: true };
        expect(yield* open(ofTab, null)).toBe(true);
        expect(yield* open({ ...ofTab, terminalId: second }, null)).toBe(false);
        expect(yield* open(ofPage, null)).toBe(true);
        expect(yield* open({ ...ofPage, id: crypto.randomUUID() }, null)).toBe(false);
        // Two press "Connect again": the second one finds another shell than the one that has ended.
        expect(yield* open({ ...ofTab, terminalId: second }, first)).toBe(true);
        expect(yield* open({ ...ofTab, terminalId: terminal() }, first)).toBe(false);
        expect([yield* shell(tab), yield* pageOf(host.id)]).toEqual([{ ...ofTab, terminalId: second }, ofPage]);
        yield* remove(host.id);
        expect([yield* shell(tab), yield* shellsOf(host.id)]).toEqual([undefined, []]);
      }),
    );

    it.effect("knows how far a file has come, until it is there or its host is gone", () =>
      Effect.gen(function* () {
        const { abandoned, beginUpload, endUpload, put, remove, upload, written } = yield* HostStore;
        const host = yield* hostIn();
        yield* put(host);
        const more = { hostId: host.id, path: "/srv/tides.tar", size: 5_000_000_000 };
        const [first, second] = [crypto.randomUUID(), crypto.randomUUID()];
        yield* beginUpload({ ...more, id: first, part: "/srv/.first.part" });
        yield* beginUpload({ ...more, id: second, part: "/srv/.second.part" });
        yield* written(first, 4_000_000_000);
        const there = { ...more, id: first, part: "/srv/.first.part", written: 4_000_000_000 };
        expect(yield* upload(first)).toEqual(there);
        const left = (before: number) =>
          Effect.map(abandoned(before), (all) => all.filter(({ hostId }) => hostId === host.id));
        expect(yield* left(0)).toEqual([]);
        expect(yield* left(FAR_AWAY)).toHaveLength(2);
        yield* endUpload(first);
        expect(yield* upload(first)).toBeUndefined();
        yield* remove(host.id);
        expect(yield* upload(second)).toBeUndefined();
      }),
    );
  });
};
