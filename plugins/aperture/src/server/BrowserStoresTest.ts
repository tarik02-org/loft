import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BrowserId, ServerId } from "../Browser.ts";
import type { Browser, TabIcon } from "../Browser.ts";
import type { PortRef } from "../Port.ts";
import type { Proxy, ProxyId } from "../Way.ts";
import { BrowserStore } from "./BrowserStore.ts";
import { PortStore } from "./PortStore.ts";
import { ServerStore } from "./ServerStore.ts";
import type { StoredServer } from "./ServerStore.ts";
import { REMEMBERED, TabStore } from "./TabStore.ts";
import type { KnownTab } from "./TabStore.ts";
import { WayStore } from "./WayStore.ts";
import type { KeptWay } from "./WayStore.ts";

interface BrowserInMemory extends Omit<Browser, "projectId" | "sessionId"> {
  readonly projectId: ProjectId | null;
  readonly sessionId: string | null;
  readonly createdAt: number;
  readonly usedAt: number;
  readonly tunnel: { readonly by: string; readonly until: number } | null;
}
interface TabInMemory extends KnownTab {
  readonly closedAt: number | null;
}
/** What the plugin keeps, in the order that it came. */
export interface BrowserRows {
  readonly servers: Map<ServerId, StoredServer>;
  readonly browsers: Map<BrowserId, BrowserInMemory>;
  readonly tabs: Array<TabInMemory>;
  readonly icons: Map<string, TabIcon & { readonly id: BrowserId }>;
  readonly ports: Array<PortRef>;
  readonly addresses: Array<PortRef & { readonly address: string }>;
  readonly proxies: Map<ProxyId, Proxy>;
  readonly ways: Array<KeptWay & { readonly id: BrowserId }>;
}
export const makeBrowserRows = (): BrowserRows => ({
  servers: new Map(),
  browsers: new Map(),
  tabs: [],
  icons: new Map(),
  ports: [],
  addresses: [],
  proxies: new Map(),
  ways: [],
});

const removeWhere = <A>(all: Array<A>, isIt: (one: A) => boolean) => {
  const left = all.filter((one) => !isIt(one));
  all.splice(0, all.length, ...left);
};
const forget = ({ browsers, tabs, icons, ways }: BrowserRows, id: BrowserId) => {
  browsers.delete(id);
  removeWhere(ways, (way) => way.id === id);
  removeWhere(tabs, (tab) => tab.id === id);
  for (const [key, icon] of icons) {
    if (icon.id === id) {
      icons.delete(key);
    }
  }
};
/** What becomes of it all as a project is deleted. */
export const withoutProject = ({ browsers, ports, addresses }: BrowserRows, id: ProjectId): void => {
  for (const [key, browser] of browsers) {
    if (browser.projectId === id) {
      browsers.set(key, { ...browser, projectId: null });
    }
  }
  removeWhere(ports, ({ projectId }) => projectId === id);
  removeWhere(addresses, ({ projectId }) => projectId === id);
};

const isIn =
  ({ serverId, sessionId }: Pick<Browser, "serverId" | "sessionId">) =>
  (one: { readonly serverId: ServerId; readonly sessionId: string | null }) =>
    one.serverId === serverId && one.sessionId === sessionId;
const at = <A>(use: (now: number) => A) => Effect.map(Clock.currentTimeMillis, use);

const serverStoreTest = (rows: BrowserRows) =>
  Layer.succeed(ServerStore, {
    all: Effect.sync(() => [...rows.servers.values()]),
    add: (server) =>
      Effect.sync(() => {
        const before = [...rows.servers.values()].find(
          ({ address, credential }) => address === server.address && credential === server.credential,
        );
        const { id, name } = before ?? { id: ServerId.make(crypto.randomUUID()), name: server.name };
        rows.servers.set(id, { ...server, id, name });
        return { id, name };
      }),
    rename: (id, name) =>
      Effect.sync(() => {
        const server = rows.servers.get(id);
        if (server !== undefined) {
          rows.servers.set(id, { ...server, name });
        }
      }),
    remove: (id) =>
      Effect.sync(() => {
        const name = rows.servers.get(id)?.name;
        rows.servers.delete(id);
        for (const browser of rows.browsers.values()) {
          if (browser.serverId === id) {
            forget(rows, browser.id);
          }
        }
        return name;
      }),
  });

const browserStoreTest = (rows: BrowserRows) => {
  const { browsers } = rows;
  const shown = (isIt: (browser: Browser) => boolean) =>
    Effect.sync(() =>
      [...browsers.values()]
        .toReversed()
        .toSorted((one, other) => other.usedAt - one.usedAt || other.createdAt - one.createdAt)
        .flatMap(({ id, serverId, projectId, sessionId, label, isMade, goes }) =>
          projectId === null || sessionId === null ? [] : [{ id, serverId, projectId, sessionId, label, isMade, goes }],
        )
        .filter(isIt),
    );
  const change = (id: BrowserId, to: Partial<BrowserInMemory>) => {
    const browser = browsers.get(id);
    if (browser !== undefined) {
      browsers.set(id, { ...browser, ...to });
    }
  };
  const add = (browser: Omit<BrowserInMemory, "id" | "createdAt" | "usedAt" | "tunnel">) =>
    at((now) => {
      const id = BrowserId.make(crypto.randomUUID());
      browsers.set(id, { ...browser, id, createdAt: now, usedAt: now, tunnel: null });
      return id;
    });
  return Layer.succeed(BrowserStore, {
    all: shown(() => true),
    ofProject: (id) => shown(({ projectId }) => projectId === id),
    get: (id) =>
      Effect.map(
        shown((browser) => browser.id === id),
        ([browser]) => browser,
      ),
    sharing: ({ id, sessionId }) => shown((browser) => browser.sessionId === sessionId && browser.id !== id),
    begin: (browser) => add({ ...browser, sessionId: null, isMade: true, goes: true }),
    made: (id, sessionId) => Effect.sync(() => change(id, { sessionId })),
    attach: (browser) =>
      Effect.suspend(() => {
        const before = [...browsers.values()].find((one) => isIn(browser)(one) && one.projectId === browser.projectId);
        if (before === undefined) {
          return add({ ...browser, isMade: false });
        }
        change(before.id, { label: browser.label });
        return Effect.succeed(before.id);
      }),
    used: (id) => at((usedAt) => change(id, { usedAt })),
    forget: (id) => Effect.sync(() => forget(rows, id)),
    leftovers: (unmadeFor) =>
      at((now) => {
        const all = [...browsers.values()];
        return all
          .filter(
            ({ projectId, sessionId, createdAt }) =>
              projectId === null || (sessionId === null && createdAt < now - Duration.toMillis(unmadeFor)),
          )
          .map(({ id, serverId, sessionId, goes }) => ({
            id,
            serverId,
            sessionId,
            goes:
              goes &&
              (sessionId === null || !all.filter(isIn({ serverId, sessionId })).some((one) => one.projectId !== null)),
          }));
      }),
    holdTunnel: (id, by, lease) =>
      at((now) => {
        const browser = browsers.get(id);
        if (browser === undefined) {
          return false;
        }
        const { tunnel } = browser;
        const isFree = tunnel === null || tunnel.by === by || tunnel.until < now;
        if (isFree) {
          change(id, { tunnel: { by, until: now + Duration.toMillis(lease) } });
        }
        return isFree;
      }),
    letTunnelGo: (id, by) =>
      Effect.sync(() => {
        if (browsers.get(id)?.tunnel?.by === by) {
          change(id, { tunnel: null });
        }
      }),
  });
};

/** Those that were closed last go first, and one that never was before all. */
const byClosing = (one: TabInMemory, other: TabInMemory) =>
  (other.closedAt ?? Infinity) === (one.closedAt ?? Infinity)
    ? 0
    : (other.closedAt ?? Infinity) - (one.closedAt ?? Infinity);
const known = ({ id, tab, title, url, isOpen, isUnwanted }: TabInMemory): KnownTab => ({
  id,
  tab,
  title,
  url,
  isOpen,
  isUnwanted,
});
const tabStoreTest = ({ tabs, icons, browsers }: BrowserRows) => {
  const sorted = () =>
    tabs.toSorted(
      (one, other) => Number(other.isOpen) - Number(one.isOpen) || byClosing(one, other) || one.tab - other.tab,
    );
  const shown = (isIt: (tab: TabInMemory) => boolean) =>
    Effect.sync(() =>
      sorted()
        .filter(isIt)
        .map(({ id, tab, title, url, isOpen }) => ({ id, tab, title, url, isOpen })),
    );
  const put = (tab: TabInMemory) => {
    removeWhere(tabs, (one) => one.id === tab.id && one.tab === tab.tab);
    tabs.push(tab);
  };
  const find = (id: BrowserId, number: number) => tabs.find((one) => one.id === id && one.tab === number);
  return Layer.succeed(TabStore, {
    all: shown(() => true),
    ofProject: (id) => shown((tab) => browsers.get(tab.id)?.projectId === id),
    ofBrowser: (id) =>
      Effect.sync(() =>
        sorted()
          .filter((tab) => tab.id === id)
          .map(known),
      ),
    get: ({ id, tab }) =>
      Effect.sync(() => {
        const found = find(id, tab);
        return found === undefined ? undefined : known(found);
      }),
    seen: (id, there, gone) =>
      at((now) => {
        for (const { tab, title, url } of there) {
          const { isUnwanted = false, closedAt = null } = find(id, tab) ?? {};
          put({ id, tab, title, url, isUnwanted, isOpen: !isUnwanted, closedAt: isUnwanted ? closedAt : null });
        }
        for (const tab of gone) {
          const before = find(id, tab);
          if (before !== undefined) {
            put({ ...before, isOpen: false, isUnwanted: false, closedAt: before.closedAt ?? now });
          }
        }
        const remembered = new Set(
          tabs
            .filter((tab) => tab.id === id && !tab.isOpen)
            .toSorted((one, other) => byClosing(one, other) || other.tab - one.tab)
            .slice(0, REMEMBERED),
        );
        removeWhere(tabs, (tab) => tab.id === id && !tab.isOpen && !tab.isUnwanted && !remembered.has(tab));
      }),
    close: ({ id, tab }) =>
      at((closedAt) => {
        const { title, url } = find(id, tab) ?? { title: "", url: "" };
        put({ id, tab, title, url, isOpen: false, isUnwanted: true, closedAt });
      }),
    icon: (id, site) =>
      Effect.sync(() => {
        const icon = icons.get(`${id} ${site}`);
        return icon === undefined ? undefined : { type: icon.type, bytes: icon.bytes };
      }),
    keepIcon: (id, site, { type, bytes }) => Effect.sync(() => void icons.set(`${id} ${site}`, { id, type, bytes })),
  });
};

const isSame = (one: PortRef) => (other: PortRef) =>
  one.projectId === other.projectId && one.environmentId === other.environmentId && one.port === other.port;
const portStoreTest = ({ ports, addresses }: BrowserRows) => {
  const open = ({ projectId, environmentId, port }: PortRef) => {
    if (!ports.some(isSame({ projectId, environmentId, port }))) {
      ports.push({ projectId, environmentId, port });
    }
  };
  const unlead = (id: ProjectId, address: string) =>
    removeWhere(addresses, (one) => one.projectId === id && one.address === address);
  return Layer.succeed(PortStore, {
    openIn: (id) =>
      Effect.sync(() =>
        ports
          .filter(({ projectId }) => projectId === id)
          .map(({ environmentId, port }): { environmentId: EnvironmentId; port: number } => ({ environmentId, port })),
      ),
    ledIn: (id) =>
      Effect.sync(() =>
        addresses
          .filter(({ projectId }) => projectId === id)
          .map(({ address, environmentId, port }) => ({ address, environmentId, port }))
          .toSorted((one, other) => one.address.localeCompare(other.address)),
      ),
    open: (port) => Effect.sync(() => open(port)),
    close: (port) =>
      Effect.sync(() => {
        removeWhere(ports, isSame(port));
        removeWhere(addresses, isSame(port));
      }),
    lead: ({ projectId, environmentId, port }, address) =>
      Effect.sync(() => {
        open({ projectId, environmentId, port });
        unlead(projectId, address);
        addresses.push({ projectId, environmentId, port, address });
      }),
    unlead: (id, address) => Effect.sync(() => unlead(id, address)),
  });
};

const wayStoreTest = ({ proxies, ways }: BrowserRows) =>
  Layer.succeed(WayStore, {
    proxies: Effect.sync(() => [...proxies.values()].toSorted((one, other) => one.name.localeCompare(other.name))),
    put: (proxy) => Effect.sync(() => void proxies.set(proxy.id, proxy)),
    remove: (id) => Effect.sync(() => void proxies.delete(id)),
    ofBrowser: (id) =>
      Effect.sync(() =>
        ways
          .filter((one) => one.id === id)
          .map(({ site, way }) => ({ site, way }))
          .toSorted((one, other) => one.site.localeCompare(other.site)),
      ),
    say: (id, site, way) =>
      Effect.sync(() => {
        removeWhere(ways, (one) => one.id === id && one.site === site);
        if (way !== null) {
          ways.push({ id, site, way });
        }
      }),
    browsersWith: (way) => Effect.sync(() => [...new Set(ways.filter((one) => one.way === way).map(({ id }) => id))]),
  });

/** All that the plugin keeps, over the same rows in memory. */
export const browserStoresTest = (rows: BrowserRows) =>
  Layer.mergeAll(
    serverStoreTest(rows),
    browserStoreTest(rows),
    tabStoreTest(rows),
    portStoreTest(rows),
    wayStoreTest(rows),
  );
