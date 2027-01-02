import type { ProjectId } from "@loft/domain/Project";
import { clientOf, followed } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { useLook, useStatuses } from "@loft/plugin/client/connectionStatus";
import { useFork } from "@loft/plugin/client/effects";
import { makePluginContext } from "@loft/plugin/client/shared";
import { skipToken, useQueries, useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Base64 from "effect/encoding/Base64";
import { useEffect, useEffectEvent, useMemo } from "react";
import { createStore, useStore } from "zustand";

import { ApertureRpcs } from "../ApertureRpcs.ts";
import { siteOf } from "../Browser.ts";
import type { Browser, BrowserId, BrowserTab, LoginHere, OpenTab, Server, ServerId, TabRef, Use } from "../Browser.ts";
import { isSame, withMissed } from "../client/leading.ts";
import type { HeardMissed } from "../client/leading.ts";
import { backTo } from "../client/addresses.ts";
import type { OfBrowser } from "../client/addresses.ts";
import { withBlocked } from "../client/blocking.ts";
import { merged } from "../client/merging.ts";
import type { Live } from "../client/merging.ts";
import { makeSight } from "../client/sight.ts";
import type { Missed, PortsHere } from "../Port.ts";
import type { Blocked, SaidWay, WayPlace } from "../Way.ts";
import { TOPICS } from "../topics.ts";
import { makeSeats } from "./seats.ts";

/** After this long without another change, the server is told to look at a browser. */
const QUIET_MILLISECONDS = 400;

/** A tab that the person has opened in a browser, by a link or by what its page does. */
interface Opened extends TabRef {
  /** Where they did it. */
  readonly from: number;
}

function makeTopic<News>() {
  const watchers = new Set<(news: News) => void>();
  return {
    tell: (news: News) => {
      for (const watcher of watchers) {
        watcher(news);
      }
    },
    watch: (watcher: (news: News) => void) => {
      watchers.add(watcher);
      return () => {
        watchers.delete(watcher);
      };
    },
  };
}

const askServer = clientOf(ApertureRpcs);

/** What the server and the connections here tell by themselves, for components. */
function makeStore(client: Effect.Success<typeof askServer>) {
  const sight = makeSight();
  const uses = makeTopic<Use>();
  const openings = makeTopic<Opened>();
  const looks = new Map<BrowserId, number>();
  const missed = createStore<{ readonly all: ReadonlyArray<HeardMissed> }>(() => ({ all: [] }));
  const blocked = createStore<{ readonly all: ReadonlyArray<Blocked> }>(() => ({ all: [] }));
  const ask = (wanted: OpenTab) => Effect.runFork(client.openTab(wanted));
  /** Tabs that are on their way, by the keys of their requests. */
  const pending = new Map<string, ReturnType<typeof ask>>();
  const notice = (id: BrowserId) => {
    window.clearTimeout(looks.get(id));
    looks.set(
      id,
      window.setTimeout(() => {
        looks.delete(id);
        Effect.runFork(Effect.catchTag(client.noticeTabs({ id }), "ServerAway", () => Effect.void));
      }, QUIET_MILLISECONDS),
    );
  };
  const closeForAll = (which: TabRef) => {
    sight.closes(which);
    // If Loft's server is away, the tab stays in its browser, and is found under "+".
    Effect.runFork(Effect.catchTag(client.closeTab(which), ["ApertureProblem", "ServerAway"], () => Effect.void));
  };
  return {
    client,
    /** What connections see, for `usePages`. */
    sight: sight.store,
    /** What pages wanted in vain, until somebody has done something about it. */
    missed,
    misses: (one: Missed) => {
      missed.setState(({ all }) => ({ all: withMissed(all, { ...one, at: Date.now() }) }));
    },
    forget: (one: Missed) => {
      missed.setState(({ all }) => ({ all: all.filter((other) => !isSame(one, other)) }));
    },
    /** What stands between pages and where they want to go. */
    blocked,
    blocks: (one: Blocked) => {
      blocked.setState(({ all }) => ({ all: withBlocked(all, one) }));
    },
    used: uses.tell,
    /** Tells of a browser that an agent begins to use. */
    onUse: uses.watch,
    /** Tells of tabs that the person opens in browsers. */
    onOpened: openings.watch,
    opened: openings.tell,
    seats: makeSeats(),
    /** What a connection sees now; `undefined` once it sees nothing any more. */
    sees: (seat: number, now: Live | undefined) => {
      sight.sees(seat, now);
      if (now !== undefined) {
        notice(now.id);
      }
    },
    /** Closes it in its browser, unless somebody else is at it: then it only went away here, and is found under "+". */
    close: (which: TabRef) => {
      if (!sight.isShared(which)) {
        closeForAll(which);
      }
    },
    closeForAll,
    /** What to show for a tab of Loft that was closed. Its page may go on, as somebody else is at it. */
    back: (of: OfBrowser, projectId: ProjectId) =>
      Effect.gen(function* () {
        const browser = (yield* client.browsers()).find(({ id }) => id === of.id);
        if (browser === undefined) {
          return undefined;
        }
        const told = yield* client.tabs({ projectId: browser.projectId });
        const { live, gone } = sight.store.getState();
        return backTo(of, { isOwn: browser.projectId === projectId, tabs: merged(told, live.values(), gone) });
      }),
    isShared: sight.isShared,
    works: sight.works,
    /** Whether tabs are on their way that the person has asked for. */
    isOpening: () => pending.size > 0,
    /** Opens a tab, once for each key. */
    open: (wanted: OpenTab) =>
      Effect.suspend(() => {
        const before = pending.get(wanted.key);
        if (before !== undefined) {
          return Fiber.join(before);
        }
        const opening = ask(wanted);
        pending.set(wanted.key, opening);
        opening.addObserver(() => {
          pending.delete(wanted.key);
        });
        return Fiber.join(opening);
      }),
    /** Closes a tab that is still on its way, once it is there. */
    abandon: (key: string) => {
      pending.get(key)?.addObserver((exit) => {
        if (Exit.isSuccess(exit)) {
          closeForAll(exit.value);
        }
      });
    },
  };
}

/**
 * Whether Aperture takes this device for a phone. It does not say so before it shows a tab, and a tab that Loft opened for
 * a phone would be a desktop's again if it saw this another way.
 */
export const isApertureOnPhone = (): boolean =>
  window.matchMedia("(pointer: coarse)").matches && Math.min(window.innerWidth, window.innerHeight) <= 600;

/** Asks the server, and keeps what it tells by itself. */
export const makeAperture = Effect.fn("makeAperture")(function* () {
  const client = yield* askServer;
  const store = makeStore(client);
  yield* followed(client.uses(), store.used);
  yield* followed(client.missed(), store.misses);
  yield* followed(client.blocked(), store.blocks);
  yield* followed(client.atWork(), store.works);
  return store;
});
export type Aperture = Effect.Success<ReturnType<typeof makeAperture>>;

export const { within, useShared: useAperture } = makePluginContext<Aperture>();

const ALL = "aperture";
/** For what follows one of `TOPICS`: the server says when it is another way. */
const FOLLOWED = Infinity;
const NO_BROWSERS: ReadonlyArray<Browser> = [];

/** The same with why it is not known, for where a page would say that there is none. */
export function useServerList() {
  const { client } = useAperture();
  return useQuery({ queryKey: [ALL, TOPICS.servers], queryFn: asking(() => client.servers()), staleTime: FOLLOWED });
}
/** The Apertures there are; nothing until that is known. */
export const useServers = (): ReadonlyArray<Server> | undefined => useServerList().data;

/** Those of all projects, the one that was used last first. */
export function useBrowsers() {
  const { client } = useAperture();
  const { data, isFetching, error } = useQuery({
    queryKey: [ALL, TOPICS.browsers],
    queryFn: asking(() => client.browsers()),
    staleTime: FOLLOWED,
  });
  return { browsers: data ?? NO_BROWSERS, isKnown: data !== undefined, isFetching, error };
}

const together = (all: ReadonlyArray<UseQueryResult<ReadonlyArray<BrowserTab>>>) => ({
  known: all.some(({ data }) => data === undefined) ? undefined : all.flatMap(({ data = [] }) => data),
  error: all.find(({ error }) => error !== null)?.error ?? null,
});

/**
 * The tabs of the browsers of some projects, as the server knows them, and as the connections here see them; nothing until
 * the server has said it of all.
 */
export const usePages = (projectIds: ReadonlyArray<ProjectId>): ReadonlyArray<BrowserTab> | undefined =>
  useAskedPages(projectIds).pages;

/** The same with why it is not known. */
export function useAskedPages(projectIds: ReadonlyArray<ProjectId>) {
  const { client, sight } = useAperture();
  const { live, gone } = useStore(sight);
  const { known, error } = useQueries({
    queries: [...new Set(projectIds)].map((projectId) => ({
      queryKey: [ALL, TOPICS.browsers, projectId],
      queryFn: asking(() => client.tabs({ projectId })),
      staleTime: FOLLOWED,
    })),
    combine: together,
  });
  const pages = useMemo(
    () => (known === undefined ? undefined : merged(known, live.values(), gone)),
    [known, live, gone],
  );
  return { pages, error };
}

/** Those of one browser. */
export function usePagesOf(id: BrowserId | undefined): ReadonlyArray<BrowserTab> | undefined {
  const projectId = useBrowsers().browsers.find((one) => one.id === id)?.projectId;
  return usePages(projectId === undefined ? [] : [projectId])?.filter((tab) => tab.id === id);
}

/** A tab of a browser, as far as it is known. */
export const useBrowserTab = ({ id, tab }: TabRef): BrowserTab | undefined =>
  usePagesOf(id)?.find((one) => one.tab === tab);

/** Calls the latest `told`. */
function useTold<News>(watch: (watcher: (news: News) => void) => () => void, told: (news: News) => void) {
  const tell = useEffectEvent(told);
  useEffect(() => watch((news) => tell(news)), [watch]);
}
export const useUses = (told: (use: Use) => void) => useTold(useAperture().onUse, told);
export const useOpened = (told: (opened: Opened) => void) => useTold(useAperture().onOpened, told);

/** A page that has just loaded may tell of its icon a moment later. */
const ICON_AGAIN_MILLISECONDS = 3000;
const ICON_TRIES = 4;

/** The icon of a tab's page as the source of an image. The browser fetched it, and Loft's server hands it on. */
export function useIcon(tab: BrowserTab | undefined): string | undefined {
  const { client, sight } = useAperture();
  const isLive = useStore(sight, ({ live }) => [...live.values()].some(({ id }) => id === tab?.id));
  const site = siteOf(tab?.url ?? "");
  const { data } = useQuery({
    // By site and not by page: they share it. One that sleeps does not tell those that are not known yet.
    queryKey: ["aperture-icon", tab?.id, site, isLive],
    queryFn:
      tab === undefined
        ? skipToken
        : asking(() =>
            Effect.map(client.tabIcon({ id: tab.id, tab: tab.tab }), (icon) =>
              icon === null ? null : `data:${icon.type};base64,${Base64.encode(icon.bytes)}`,
            ),
          ),
    enabled: site !== undefined,
    staleTime: Infinity,
    retry: false,
    refetchInterval: ({ state }) =>
      isLive && state.data === null && state.dataUpdateCount < ICON_TRIES ? ICON_AGAIN_MILLISECONDS : false,
  });
  return data ?? undefined;
}

const NO_PORTS: ReadonlyArray<PortsHere> = [];
const PORTS_AGAIN_MILLISECONDS = 15_000;

/** The ports of a project's environments. What listens is only known by looking, so it is looked for as long as `shown`. */
export function usePorts(
  projectId: ProjectId | undefined,
  { shown = true, every = PORTS_AGAIN_MILLISECONDS }: { readonly shown?: boolean; readonly every?: number } = {},
) {
  const { client } = useAperture();
  const { data, dataUpdatedAt } = useQuery({
    queryKey: [ALL, TOPICS.ports, projectId],
    queryFn: projectId === undefined ? skipToken : asking(() => client.ports({ projectId })),
    enabled: shown,
    refetchInterval: every,
  });
  return { ports: data ?? NO_PORTS, lookedAt: dataUpdatedAt };
}

/** What pages of a browser wanted in vain. */
export function useMissed(id: BrowserId): ReadonlyArray<HeardMissed> {
  const all = useStore(useAperture().missed, (state) => state.all);
  return useMemo(() => all.filter(({ browserId }) => browserId === id), [all, id]);
}

/** What stands in the way of pages of a browser. */
export function useBlocked(id: BrowserId): ReadonlyArray<Blocked> {
  const all = useStore(useAperture().blocked, (state) => state.all);
  return useMemo(() => all.filter(({ browserId }) => browserId === id), [all, id]);
}

export function useProxies() {
  const { client } = useAperture();
  return useQuery({ queryKey: [ALL, TOPICS.ways], queryFn: asking(() => client.proxies()), staleTime: FOLLOWED });
}
/** Through what browsers of a project may go out; nothing until that is known. Environments come and go meanwhile. */
export function useWays(projectId: ProjectId) {
  const { client } = useAperture();
  const place: WayPlace = { _tag: "Project", id: projectId };
  return useQuery({
    queryKey: [ALL, TOPICS.ways, "offered", projectId],
    queryFn: asking(() => client.ways({ place })),
    refetchInterval: PORTS_AGAIN_MILLISECONDS,
  }).data;
}
const NO_WAYS: ReadonlyArray<SaidWay> = [];
/** What is said of a browser; nothing for Aperture's own server. */
export function useWaysOf(id: BrowserId): ReadonlyArray<SaidWay> {
  const { client } = useAperture();
  const { data = NO_WAYS } = useQuery({
    queryKey: [ALL, TOPICS.ways, "of", id],
    queryFn: asking(() => client.waysOf({ id })),
    staleTime: FOLLOWED,
  });
  return data;
}

/** How each Aperture does. */
export function useServerStatuses() {
  const { client } = useAperture();
  return useStatuses(ALL, () => client.statuses());
}
export function useLookAt(id: ServerId) {
  const { client } = useAperture();
  useLook(ALL, id, () => client.look({ id }));
}

/** Apertures whose browsers cannot reach environments. */
export function useUnable(): ReadonlyArray<ServerId> {
  const { client } = useAperture();
  const { data = [] } = useQuery({
    queryKey: [ALL, "unable"],
    queryFn: asking(() => client.unable()),
    refetchInterval: PORTS_AGAIN_MILLISECONDS,
  });
  return data;
}

/** The logins for the page that a tab shows. */
export function useLogins({ id, tab }: TabRef, url: string): ReadonlyArray<LoginHere> {
  const { client } = useAperture();
  const site = siteOf(url);
  const { data = [] } = useQuery({
    queryKey: [ALL, "logins", id, tab, site],
    queryFn: asking(() => client.logins({ id, tab })),
    enabled: site !== undefined,
    retry: false,
  });
  return data;
}

/** Who else sees a browser at Aperture. */
export function useSeenBy(id: BrowserId) {
  const { client } = useAperture();
  return useQuery({ queryKey: [ALL, "seenBy", id], queryFn: asking(() => client.seenBy({ id })), retry: false }).data;
}

/** Has the server hold the tunnel of a browser while somebody watches it here. */
export function useWatching(id: BrowserId): void {
  const { client } = useAperture();
  useFork(() => followed(client.watch({ id }), () => {}), [client, id]);
}

const SOON = 3000;

export function useStates(projectId: ProjectId, shown: boolean) {
  const { client } = useAperture();
  return useQuery({
    queryKey: [ALL, "states", projectId],
    queryFn: asking(() => client.states({ projectId })),
    enabled: shown,
    refetchInterval: SOON,
  });
}
export function useAttachable(projectId: ProjectId, wanted: boolean) {
  const { client } = useAperture();
  return useQuery({
    queryKey: [ALL, "attachable", projectId],
    queryFn: asking(() => client.attachable({ projectId })),
    enabled: wanted,
    retry: false,
  });
}

/** Changes something, and reads all again that Aperture said. */
function useChange<Input, Output>(change: (client: Aperture["client"], input: Input) => Effect.Effect<Output, Error>) {
  const { client } = useAperture();
  return usePluginChange(ALL, (input: Input) => change(client, input));
}
type Asks<Name extends keyof Aperture["client"]> = Parameters<Aperture["client"][Name]>[0];
export const useAddServer = () => useChange((client, server: Asks<"addServer">) => client.addServer(server));
export const useRemoveServer = () => useChange((client, server: Asks<"removeServer">) => client.removeServer(server));
export const useCreate = () => useChange((client, place: Asks<"create">) => client.create(place));
export const useAttach = () => useChange((client, wanted: Asks<"attach">) => client.attach(wanted));
export const useRemove = () => useChange((client, browser: Asks<"remove">) => client.remove(browser));
export const useOpenPort = () => useChange((client, port: Asks<"openPort">) => client.openPort(port));
export const useClosePort = () => useChange((client, port: Asks<"closePort">) => client.closePort(port));
export const useLead = () => useChange((client, lead: Asks<"lead">) => client.lead(lead));
export const useUnlead = () => useChange((client, lead: Asks<"unlead">) => client.unlead(lead));
export const useSaveProxy = () => useChange((client, proxy: Asks<"saveProxy">) => client.saveProxy(proxy));
export const useRemoveProxy = () => useChange((client, proxy: Asks<"removeProxy">) => client.removeProxy(proxy));
export const useTryProxy = () => useChange((client, proxy: Asks<"tryProxy">) => client.tryProxy(proxy));
export const useGo = () => useChange((client, where: Asks<"go">) => client.go(where));
export const useSuspend = () => useChange((client, browser: Asks<"suspend">) => client.suspend(browser));
export const useFillIn = () => useChange((client, wanted: Asks<"fillIn">) => client.fillIn(wanted));
export const useResume = () => useChange((client, browser: Asks<"resume">) => client.resume(browser));
