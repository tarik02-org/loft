import type { Project } from "@loft/domain/Project";
import { useCommand } from "@loft/plugin/client/Command";
import { useOpenTabs, useTabs } from "@loft/plugin/client/Tabs";
import type { Tabs } from "@loft/plugin/client/Tabs";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { Suspense, lazy, useEffect, useEffectEvent, useRef } from "react";
import { useStore } from "zustand";

import { browserAt, chooseAt, isTabRef, newTabAt, shownBy } from "../client/addresses.ts";
import type { TabRef } from "../Browser.ts";
import { SHOW_BROWSER } from "../client/commands.ts";
import { knownOf, stepsFor, withNew } from "../client/following.ts";
import { PLUGIN } from "../mention.ts";
import { useAperture, useBrowsers, useOpened, usePages, useServers, useUses } from "./aperture.ts";

const ApertureToasts = lazy(() => import("./ApertureToasts.tsx"));

const arrange = Effect.fnUntraced(function* (
  tabs: Tabs["Service"],
  refs: ReadonlyArray<TabRef>,
  followed: Omit<Parameters<typeof stepsFor>[0], "shown">,
) {
  const shown = yield* Effect.forEach(refs, ({ id, tab }) =>
    Effect.map(tabs.isActive(browserAt({ id, tab })), (isActive) => ({ id, tab, isActive })),
  );
  const { close, replace, add } = stepsFor({ ...followed, shown });
  yield* Effect.forEach(close, (tab) => tabs.close(browserAt(tab)), { discard: true });
  yield* Effect.forEach(replace, ({ tab, by }) => tabs.replace(browserAt(tab), browserAt(by)), { discard: true });
  yield* Effect.forEach(add, (tab) => tabs.offer(browserAt(tab)), { discard: true });
});

/** Keeps Loft's tabs as those of the browsers are. */
export function Companion({ project }: { readonly project: Project }) {
  const { seats, isOpening } = useAperture();
  const servers = useServers();
  const { browsers, isKnown } = useBrowsers();
  const { seats: all } = useStore(seats.store);
  const tabs = useTabs();
  const start = useStart();
  const shown = useOpenTabs();
  // A message may have led to one of another project.
  const inSight = new Set(shown.map(shownBy).map((one) => one?.id));
  const now = usePages([project.id, ...browsers.flatMap(({ id, projectId }) => (inSight.has(id) ? [projectId] : []))]);
  const seen = useRef<Pick<Parameters<typeof stepsFor>[0], "known" | "familiar" | "browsers">>(undefined);

  const follow = useEffectEvent((pages: NonNullable<typeof now>, its: typeof browsers, addresses: typeof shown) => {
    const before = seen.current;
    const refs = addresses.map(shownBy).filter(isTabRef);
    const there = new Set(its.map(({ id }) => id));
    const after = {
      browsers: there,
      known: new Set([...(before?.known ?? []), ...knownOf(pages)]),
      familiar: new Set(pages.map(({ id }) => id)),
    };
    seen.current = after;
    // What the person has asked for comes to where they asked for it.
    const { known, familiar } = before === undefined || isOpening() ? after : before;
    start(arrange(tabs, refs, { tabs: pages, browsers: withNew(there, refs, before?.browsers), known, familiar }));
  });
  useEffect(() => {
    if (isKnown && now !== undefined) {
      follow(now, browsers, shown);
    }
  }, [isKnown, browsers, now, shown]);

  useOpened(({ id, tab }) => {
    start(tabs.open(browserAt({ id, tab })));
  });
  useUses(({ browser: { id, projectId }, tab }) => {
    if (projectId !== project.id) {
      return;
    }
    const last = shown.findLast((address) => shownBy(address)?.id === id);
    start(tabs.offer(tab === null ? (last ?? browserAt({ id })) : browserAt({ id, tab })));
  });
  useCommand(SHOW_BROWSER, () => {
    const last = browsers.find(({ projectId }) => projectId === project.id);
    start(
      tabs.toggle(
        servers?.length === 0 ? chooseAt : last === undefined ? newTabAt() : browserAt({ id: last.id }),
        ({ plugin }) => plugin === PLUGIN,
      ),
    );
  });

  return all.length === 0 ? null : (
    <Suspense>
      <ApertureToasts />
    </Suspense>
  );
}
