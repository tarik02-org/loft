import { expect, layer } from "@effect/vitest";
import { CredentialRef } from "@loft/domain/Credential";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import type { Browser, BrowserId } from "../src/Browser.ts";
import { BrowserStore } from "../src/server/BrowserStore.ts";
import { PortStore } from "../src/server/PortStore.ts";
import { ServerStore } from "../src/server/ServerStore.ts";
import { makeSharing } from "../src/server/splitting.ts";
import { REMEMBERED, TabStore } from "../src/server/TabStore.ts";
import { WayStore } from "../src/server/WayStore.ts";
import { ProxyId, WayId } from "../src/Way.ts";

/** What browsers are of, wherever that is kept. */
export class BrowserGround extends Context.Service<
  BrowserGround,
  {
    readonly project: Effect.Effect<ProjectId>;
    readonly removeProject: (id: ProjectId) => Effect.Effect<void>;
    readonly environment: Effect.Effect<EnvironmentId>;
    readonly zone: Effect.Effect<ZoneId>;
    /** So long goes by for all that is kept. */
    readonly passes: (time: Duration.Duration) => Effect.Effect<void>;
  }
>()("@loft/plugin-aperture/test/BrowserGround") {}

const SECOND = Duration.seconds(1);
const LEASE = Duration.seconds(30);
const later = (time: Duration.Duration) => Effect.flatMap(BrowserGround, ({ passes }) => passes(time));
const newProject = Effect.flatMap(BrowserGround, ({ project }) => project);

let servers = 0;
const aperture = () => {
  servers += 1;
  return {
    name: `aperture ${servers}`,
    address: `https://${servers}.example.com`,
    credential: CredentialRef.make(`loft/${servers}`),
    account: "Loft bot",
    place: null,
    placeId: null,
  };
};
const newServer = Effect.flatMap(ServerStore, ({ add }) => Effect.suspend(() => add(aperture())));
/** One with a session, on a server of its own if none is said. */
export const browserIn = Effect.fnUntraced(function* (more: Partial<Omit<Browser, "id" | "isMade">> = {}) {
  const { attach, get } = yield* BrowserStore;
  const serverId = more.serverId ?? (yield* newServer).id;
  const projectId = more.projectId ?? (yield* newProject);
  const id = yield* attach({ sessionId: crypto.randomUUID(), label: "Shop", goes: true, ...more, serverId, projectId });
  return yield* Effect.orDie(Effect.flatMap(get(id), Effect.fromNullishOr));
});
const ids = (all: ReadonlyArray<{ readonly id: BrowserId }>) => all.map(({ id }) => id);

export type Stores = ServerStore | BrowserStore | TabStore | PortStore | WayStore | BrowserGround;

/** What the stores of the plugin promise, whatever is behind them. */
export const browserStoresContract = <E>(stores: Layer.Layer<Stores, E>) => {
  layer(stores)("Apertures that are kept", (it) => {
    it.effect("has one for an address and a credential, which keeps its name as it is added again", () =>
      Effect.gen(function* () {
        const { add, all, rename } = yield* ServerStore;
        const said = aperture();
        const { id, name } = yield* add(said);
        expect(name).toBe(said.name);
        yield* rename(id, `${name} at work`);
        const now = { account: "Another bot", place: "Team", placeId: "team-id" };
        expect(yield* add({ ...said, name: "something else", ...now })).toEqual({ id, name: `${name} at work` });
        const other = yield* newServer;
        const kept = (yield* all).filter((one) => one.id === id || one.id === other.id);
        expect(kept[0]).toEqual({ ...said, ...now, id, name: `${name} at work` });
        expect(kept.map((one) => one.id)).toEqual([id, other.id]);
      }),
    );

    it.effect("goes with its browsers, and says what it was called", () =>
      Effect.gen(function* () {
        const { add, all, remove } = yield* ServerStore;
        const said = aperture();
        const { id } = yield* add(said);
        const [there, beside] = [yield* browserIn({ serverId: id }), yield* browserIn()];
        expect(yield* remove(id)).toBe(said.name);
        expect(yield* remove(id)).toBeUndefined();
        expect((yield* all).some((one) => one.id === id)).toBe(false);
        const { get } = yield* BrowserStore;
        expect([yield* get(there.id), yield* get(beside.id)]).toEqual([undefined, beside]);
      }),
    );
  });

  layer(stores)("browsers that are kept", (it) => {
    it.effect("shows one that Loft makes only once it has its session", () =>
      Effect.gen(function* () {
        const store = yield* BrowserStore;
        const [{ id: serverId }, projectId] = [yield* newServer, yield* newProject];
        const id = yield* store.begin({ serverId, projectId, label: "Browser 1" });
        expect([yield* store.get(id), yield* store.ofProject(projectId)]).toEqual([undefined, []]);
        yield* store.made(id, "session");
        const browser = { id, serverId, projectId, sessionId: "session", label: "Browser 1", isMade: true, goes: true };
        expect([yield* store.get(id), yield* store.ofProject(projectId)]).toEqual([browser, [browser]]);
        expect(ids(yield* store.all)).toContain(id);
      }),
    );

    it.effect("is the same one for a project and a session, and another one for each other project", () =>
      Effect.gen(function* () {
        const { attach, get, sharing, ofProject } = yield* BrowserStore;
        const { id, ...browser } = yield* browserIn({ goes: false });
        expect(browser).toMatchObject({ isMade: false, goes: false });
        expect(yield* attach({ ...browser, label: "Cart", goes: true })).toBe(id);
        expect(yield* get(id)).toEqual({ ...browser, id, label: "Cart" });
        const other = yield* browserIn({ ...browser, projectId: yield* newProject });
        expect(yield* sharing({ id, sessionId: browser.sessionId })).toEqual([other]);
        expect(ids(yield* ofProject(browser.projectId))).toEqual([id]);
      }),
    );

    it.effect("has the one first that was used last", () =>
      Effect.gen(function* () {
        const { used, ofProject } = yield* BrowserStore;
        const first = yield* browserIn();
        yield* later(SECOND);
        const second = yield* browserIn({ serverId: first.serverId, projectId: first.projectId });
        const order = Effect.map(ofProject(first.projectId), ids);
        expect(yield* order).toEqual([second.id, first.id]);
        yield* later(Duration.minutes(1));
        yield* used(first.id);
        expect(yield* order).toEqual([first.id, second.id]);
      }),
    );

    it.effect("is left over once its project is gone, or its session was never told of", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* BrowserStore, yield* BrowserGround];
        const { id: serverId } = yield* newServer;
        const [projectId, other] = [yield* newProject, yield* newProject];
        const own = yield* browserIn({ serverId, projectId });
        const lent = yield* browserIn({ serverId, projectId, goes: false });
        const shared = yield* browserIn({ serverId, projectId });
        yield* browserIn({ serverId, projectId: other, sessionId: shared.sessionId });
        const unmade = yield* store.begin({ serverId, projectId: other, label: "Browser 2" });
        const left = Effect.map(store.leftovers(Duration.minutes(3)), (all) =>
          all.filter((one) => one.serverId === serverId),
        );
        yield* later(Duration.minutes(2));
        expect(yield* left).toEqual([]);
        yield* ground.removeProject(projectId);
        const gone = [
          { id: own.id, serverId, sessionId: own.sessionId, goes: true },
          { id: lent.id, serverId, sessionId: lent.sessionId, goes: false },
          // Somebody else still works with it.
          { id: shared.id, serverId, sessionId: shared.sessionId, goes: false },
        ];
        const found = yield* left;
        expect(found).toHaveLength(3);
        expect(found).toEqual(expect.arrayContaining(gone));
        expect([yield* store.get(own.id), yield* store.ofProject(projectId)]).toEqual([undefined, []]);
        yield* later(Duration.minutes(2));
        expect(yield* left).toContainEqual({ id: unmade, serverId, sessionId: null, goes: true });
        yield* store.forget(own.id);
        expect(ids(yield* left)).not.toContain(own.id);
      }),
    );

    it.effect("has its tunnel held by one server, until that lets go or is not heard of any more", () =>
      Effect.gen(function* () {
        const { holdTunnel, letTunnelGo } = yield* BrowserStore;
        const { id } = yield* browserIn();
        const [one, other] = [crypto.randomUUID(), crypto.randomUUID()];
        const hold = (by: string) => holdTunnel(id, by, LEASE);
        expect([yield* hold(one), yield* hold(other), yield* hold(one)]).toEqual([true, false, true]);
        yield* letTunnelGo(id, other);
        expect(yield* hold(other)).toBe(false);
        yield* later(Duration.seconds(20));
        yield* hold(one);
        yield* later(Duration.seconds(20));
        expect(yield* hold(other)).toBe(false);
        yield* later(Duration.seconds(11));
        expect([yield* hold(other), yield* hold(one)]).toEqual([true, false]);
        yield* letTunnelGo(id, other);
        expect(yield* hold(one)).toBe(true);
      }),
    );
  });

  layer(stores)("tabs that are kept", (it) => {
    const shop = { tab: 1, title: "Shop", url: "https://shop.example/" };
    const news = { tab: 2, title: "News", url: "https://news.example/" };

    it.effect("knows them as they were seen last, open ones first, and those that are gone as closed", () =>
      Effect.gen(function* () {
        const { seen, ofProject, get, all } = yield* TabStore;
        const [{ id, projectId }, other] = [yield* browserIn(), yield* browserIn()];
        yield* seen(id, [shop, news], []);
        yield* seen(other.id, [shop], []);
        yield* seen(id, [{ ...news, title: "Late news" }], [1]);
        expect(yield* ofProject(projectId)).toEqual([
          { ...news, id, title: "Late news", isOpen: true },
          { ...shop, id, isOpen: false },
        ]);
        expect(yield* get({ id, tab: 1 })).toEqual({ ...shop, id, isOpen: false, isUnwanted: false });
        expect(yield* get({ id, tab: 7 })).toBeUndefined();
        expect((yield* all).filter((tab) => tab.id === other.id)).toEqual([{ ...shop, id: other.id, isOpen: true }]);
      }),
    );

    it.effect("has one that was closed stay so until it is really gone, whether it was known or not", () =>
      Effect.gen(function* () {
        const { seen, close, ofBrowser } = yield* TabStore;
        const { id } = yield* browserIn();
        yield* seen(id, [shop], []);
        yield* close({ id, tab: 1 });
        yield* close({ id, tab: 2 });
        // It is still there, with a page that it went to by itself.
        yield* seen(id, [{ ...shop, title: "Cart" }], []);
        const known = Effect.map(ofBrowser(id), (all) => new Map(all.map(({ tab, ...rest }) => [tab, rest])));
        const closed = { id, isOpen: false, isUnwanted: true };
        expect((yield* known).get(1)).toEqual({ ...closed, title: "Cart", url: shop.url });
        expect((yield* known).get(2)).toEqual({ ...closed, title: "", url: "" });
        yield* seen(id, [], [1, 2]);
        expect([...(yield* known).values()].map(({ isUnwanted }) => isUnwanted)).toEqual([false, false]);
      }),
    );

    it.effect(`remembers ${REMEMBERED} closed ones, those that were closed last, and all that are to be closed`, () =>
      Effect.gen(function* () {
        const { seen, close, ofBrowser } = yield* TabStore;
        const { id } = yield* browserIn();
        const many = Array.from({ length: REMEMBERED + 5 }, (_, at) => ({ ...shop, tab: at + 1 }));
        yield* seen(id, many, []);
        yield* close({ id, tab: 2 });
        yield* later(SECOND);
        yield* seen(id, [], [1]);
        yield* later(SECOND);
        yield* seen(
          id,
          [],
          many.map(({ tab }) => tab).filter((tab) => tab > 2 && tab < REMEMBERED + 5),
        );
        const tabs = (yield* ofBrowser(id)).map(({ tab }) => tab);
        // The open one, the one that is to be closed, and of the others the last ones.
        expect(tabs[0]).toBe(REMEMBERED + 5);
        expect(tabs).toContain(2);
        expect(tabs).not.toContain(1);
        expect(tabs).toHaveLength(REMEMBERED + 2);
      }),
    );

    it.effect("keeps the icons of sites with their browser, the last one of each", () =>
      Effect.gen(function* () {
        const { icon, keepIcon } = yield* TabStore;
        const [{ id }, other] = [yield* browserIn(), yield* browserIn()];
        const [first, last] = [
          { type: "image/x-icon", bytes: Uint8Array.of(0, 1) },
          { type: "image/png", bytes: Uint8Array.of(255, 0) },
        ];
        yield* keepIcon(id, "https://shop.example", first);
        yield* keepIcon(id, "https://shop.example", last);
        expect(yield* icon(id, "https://shop.example")).toEqual(last);
        expect(yield* icon(id, "https://news.example")).toBeUndefined();
        expect(yield* icon(other.id, "https://shop.example")).toBeUndefined();
        yield* Effect.flatMap(BrowserStore, ({ forget }) => forget(id));
        expect(yield* icon(id, "https://shop.example")).toBeUndefined();
      }),
    );
  });

  layer(stores)("ports that are open to browsers", (it) => {
    it.effect("has an address stand for one port, which is open by that, and both go with the port", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* PortStore, yield* BrowserGround];
        const [projectId, other, environmentId] = [yield* newProject, yield* newProject, yield* ground.environment];
        const at = (port: number, of = projectId) => ({ projectId: of, environmentId, port });
        yield* store.open(at(5173));
        yield* store.open(at(5173));
        yield* store.lead(at(5173), "https://b.example.com");
        yield* store.lead(at(8080), "a.test");
        yield* store.lead(at(8080, other), "a.test");
        expect(new Set((yield* store.openIn(projectId)).map(({ port }) => port))).toEqual(new Set([5173, 8080]));
        expect(yield* store.ledIn(projectId)).toEqual([
          { address: "a.test", environmentId, port: 8080 },
          { address: "https://b.example.com", environmentId, port: 5173 },
        ]);
        yield* store.lead(at(5173), "a.test");
        expect((yield* store.ledIn(projectId)).map(({ port }) => port)).toEqual([5173, 5173]);
        yield* store.unlead(projectId, "https://b.example.com");
        expect((yield* store.ledIn(projectId)).map(({ address }) => address)).toEqual(["a.test"]);
        yield* store.close(at(5173));
        expect([yield* store.openIn(projectId), yield* store.ledIn(projectId)]).toEqual([
          [{ environmentId, port: 8080 }],
          [],
        ]);
        expect(yield* store.ledIn(other)).toHaveLength(1);
        yield* ground.removeProject(other);
        expect([yield* store.openIn(other), yield* store.ledIn(other)]).toEqual([[], []]);
      }),
    );
  });

  layer(stores)("a project that began as a thread of another one", (it) => {
    it.effect("works with the same sessions, which go out the same way and reach the same ports", () =>
      Effect.gen(function* () {
        const [browsers, ports, ways] = [yield* BrowserStore, yield* PortStore, yield* WayStore];
        const environmentId = yield* Effect.flatMap(BrowserGround, ({ environment }) => environment);
        const [from, to] = [yield* newProject, yield* newProject];
        const first = yield* browserIn({ projectId: from, label: "Shop" });
        yield* later(SECOND);
        const last = yield* browserIn({ projectId: from, label: "Mail" });
        yield* ways.say(first.id, "*", WayId.make("proxy/tides"));
        yield* ports.lead({ projectId: from, environmentId, port: 3000 }, "http://quay.localhost");
        yield* Effect.flatMap(makeSharing(), (share) => share({ from, to }));
        const [before, shared] = [yield* browsers.ofProject(from), yield* browsers.ofProject(to)];
        expect(ids(before)).toEqual([last.id, first.id]);
        expect(shared.map(({ sessionId, label, goes }) => ({ sessionId, label, goes }))).toEqual(
          before.map(({ sessionId, label, goes }) => ({ sessionId, label, goes })),
        );
        const waysOf = yield* Effect.forEach(shared, ({ id }) => ways.ofBrowser(id));
        expect(waysOf.map((all) => all.map(({ way }) => way))).toEqual([[], ["proxy/tides"]]);
        expect(yield* ports.ledIn(to)).toEqual(yield* ports.ledIn(from));
        expect(yield* ports.openIn(to)).toEqual([{ environmentId, port: 3000 }]);
      }),
    );
  });

  layer(stores)("ways out that are kept", (it) => {
    it.effect("has proxies by their names, each as it was put last", () =>
      Effect.gen(function* () {
        const { proxies, put, remove } = yield* WayStore;
        const { zone } = yield* BrowserGround;
        const [one, other] = [yield* zone, yield* zone];
        const zones = onlyIn(...[one, other].toSorted());
        const pier = { name: "pier", address: "http://pier.example:80", credential: null, zones: onlyIn(one) };
        const office = { id: ProxyId.make(crypto.randomUUID()), ...pier, name: "office" };
        yield* put({ id: ProxyId.make(crypto.randomUUID()), ...pier });
        yield* put(office);
        const now = {
          ...office,
          address: "socks5://office.example:1080",
          credential: CredentialRef.make("loft/office"),
        };
        yield* put({ ...now, zones });
        expect((yield* proxies).map(({ name }) => name)).toEqual(["office", "pier"]);
        expect((yield* proxies)[0]).toEqual({ ...now, zones });
        yield* put({ ...now, zones: { _tag: "All", except: [one] } });
        expect((yield* proxies)[0]?.zones).toEqual({ _tag: "All", except: [one] });
        yield* remove(office.id);
        expect((yield* proxies).map(({ name }) => name)).toEqual(["pier"]);
      }),
    );

    it.effect("says one way for each site of a browser, until that is gone", () =>
      Effect.gen(function* () {
        const { say, ofBrowser, browsersWith } = yield* WayStore;
        const { forget } = yield* BrowserStore;
        const [{ id }, { id: beside }] = [yield* browserIn(), yield* browserIn()];
        const [office, pier] = [WayId.make(`proxy/${id}`), WayId.make(`environment/${id}`)];
        yield* say(id, "*", office);
        yield* say(id, "*.example.com", pier);
        yield* say(id, "*", pier);
        yield* say(beside, "*", pier);
        expect(yield* ofBrowser(id)).toEqual([
          { site: "*", way: pier },
          { site: "*.example.com", way: pier },
        ]);
        expect([yield* browsersWith(office), (yield* browsersWith(pier)).toSorted()]).toEqual([
          [],
          [id, beside].toSorted(),
        ]);
        yield* say(id, "*", null);
        expect(yield* ofBrowser(id)).toEqual([{ site: "*.example.com", way: pier }]);
        yield* forget(id);
        expect([yield* ofBrowser(id), yield* browsersWith(pier)]).toEqual([[], [beside]]);
      }),
    );
  });
};
