import { nameOf as nameOfRef } from "@loft/domain/Equipment";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { useEquipment } from "@loft/plugin/client/known";
import type { Choice, ChoicesProps } from "@loft/plugin/web/Choice";
import { Tabs, useOpenTabs } from "@loft/plugin/client/Tabs";
import type { InProject } from "@loft/plugin/client/services";
import { orTell } from "@loft/plugin/client/tell";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import { AppWindowIcon, GlobeIcon, ListIcon, PlusIcon, SearchIcon } from "lucide-react";

import { isBlank } from "../Browser.ts";
import type { BrowserTab } from "../Browser.ts";
import { browserAt, chooseAt, isTabRef, newTabAt, shownBy } from "../client/addresses.ts";
import { destinationOf } from "../client/destination.ts";
import { keyOf } from "../client/following.ts";
import { hostOf, titleOf } from "../client/pages.ts";
import { STATES } from "../client/states.ts";
import { PLUGIN } from "../mention.ts";
import { PageIcon } from "./PageIcon.tsx";
import { useAttach, useAttachable, useBrowsers, usePages } from "./aperture.ts";

/** Closed ones that are offered before anything is typed. */
const RECENT = 6;
const ICON = "size-4 shrink-0 text-muted-foreground opacity-80";

const iconOf = (tab: BrowserTab) => (
  <span className="flex size-4 shrink-0 items-center justify-center text-muted-foreground">
    <PageIcon of={tab} />
  </span>
);

const showing = (address: () => TabAddress): Choice["run"] => Effect.flatMap(Tabs, ({ open }) => open(address()));

/** What there is to open of browsers: a new tab, those that are not shown, those that were closed, and sessions. */
export function BrowserChoices({ project, query, isWanted, children }: ChoicesProps) {
  const { browsers } = useBrowsers();
  const tabs = usePages([project.id]) ?? [];
  const { equipmentIn } = useEquipment();
  const { bringIn } = useEquipment();
  const servers = equipmentIn(project, PLUGIN);
  const hasServer = servers.length > 0;
  const attachable = useAttachable(project.id, isWanted && hasServer);
  const attach = useAttach();
  const shown = new Set(useOpenTabs().map(shownBy).filter(isTabRef).map(keyOf));
  if (!hasServer) {
    return children([]);
  }
  // One of another zone cannot be opened any more.
  const own = browsers.filter(
    ({ projectId, serverId }) => projectId === project.id && servers.some(({ row }) => row === serverId),
  );
  /** A new tab is in the browser that was used last, or else in a new one on the first Aperture that is here. */
  const usual = own[0]?.serverId ?? (servers.find(({ isHere }) => isHere) ?? servers[0])?.row;
  /** What opening something on an Aperture brings in, and says before: whatever a person works with is here. */
  const on = (serverId: string | null | undefined) => {
    const missing = servers.find(({ row, isHere }) => row === serverId && !isHere)?.ref;
    return {
      detailed: (detail?: string) =>
        missing === undefined
          ? detail
          : [detail, `Adds ${nameOfRef(missing)}`].filter((part) => part !== undefined).join(" · "),
      run: (run: Effect.Effect<unknown, Reason, InProject>): Choice["run"] =>
        (missing === undefined ? run : Effect.andThen(bringIn(project.id, missing), run)).pipe(
          orTell("Couldn't open the browser"),
        ),
    };
  };
  const onUsual = on(usual);
  const serverOf = new Map(own.map(({ id, serverId }) => [id, serverId]));
  const nameOf = new Map(own.map(({ id, label }) => [id, label]));
  const pages = tabs.filter((tab) => nameOf.has(tab.id) && !isBlank(tab));
  const isOpen = new Set(pages.filter((tab) => tab.isOpen).map(({ url }) => url));
  const closed = pages
    .filter((tab) => !tab.isOpen && !isOpen.has(tab.url))
    .filter(({ url }, index, all) => all.findIndex((other) => other.url === url) === index);
  const destination = destinationOf(query);
  const choices: ReadonlyArray<Choice> = [
    {
      id: "new",
      title: "New tab",
      detail: onUsual.detailed(),
      icon: <PlusIcon className={ICON} />,
      run: onUsual.run(showing(() => newTabAt())),
    },
    ...pages
      .filter((tab) => tab.isOpen && !shown.has(keyOf(tab)))
      .map((tab) => ({
        id: keyOf(tab),
        title: titleOf(tab),
        detail: on(serverOf.get(tab.id)).detailed(own.length > 1 ? nameOf.get(tab.id) : hostOf(tab.url)),
        words: tab.url,
        group: "Open, but not shown",
        icon: iconOf(tab),
        run: on(serverOf.get(tab.id)).run(showing(() => browserAt(tab))),
      })),
    ...closed.map((tab, index) => ({
      id: `closed ${keyOf(tab)}`,
      title: titleOf(tab),
      detail: on(serverOf.get(tab.id)).detailed(hostOf(tab.url)),
      words: tab.url,
      group: "Closed",
      icon: iconOf(tab),
      isMore: index >= RECENT,
      run: on(serverOf.get(tab.id)).run(showing(() => newTabAt({ url: tab.url, browserId: tab.id }))),
    })),
    // Each has a profile of its own, so where a new tab opens matters.
    ...(own.length < 2 ? [] : own).map(({ id, label, serverId }) => ({
      id: `in ${id}`,
      title: `New tab in ${label}`,
      detail: on(serverId).detailed(),
      group: "Browsers here",
      icon: <AppWindowIcon className={ICON} />,
      run: on(serverId).run(showing(() => newTabAt({ browserId: id }))),
    })),
    {
      id: "all",
      title: "All browsers…",
      words: "sessions attach delete suspend",
      group: "Manage",
      icon: <ListIcon className={ICON} />,
      run: showing(() => chooseAt),
    },
    // Aperture is asked for them, so they come last.
    ...(attachable.data ?? []).map(({ serverId, sessionId, label, state }) => ({
      id: `session ${serverId} ${sessionId}`,
      title: label,
      detail: on(serverId).detailed(STATES[state]),
      group: "Other Aperture sessions",
      icon: <AppWindowIcon className={ICON} />,
      run: on(serverId).run(
        Effect.flatMap(attach.run({ projectId: project.id, serverId, sessionId, goes: false }), ({ id }) =>
          showing(() => browserAt({ id })),
        ),
      ),
    })),
    ...(destination === undefined
      ? []
      : [
          {
            id: "typed",
            title: destination.title,
            isTyped: true,
            icon: destination.title.startsWith("Open") ? (
              <GlobeIcon className={ICON} />
            ) : (
              <SearchIcon className={ICON} />
            ),
            detail: onUsual.detailed(),
            run: onUsual.run(showing(() => newTabAt({ url: destination.url }))),
          },
        ]),
  ];
  return children(choices, attachable.isLoading);
}
