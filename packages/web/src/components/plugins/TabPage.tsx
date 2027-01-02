import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { usePluginInfos } from "@loft/client/plugins/plugins";
import type { MentionTarget } from "@loft/domain/Mention";
import type { PluginId } from "@loft/domain/Plugin";
import { ProjectId } from "@loft/domain/Project";
import { parseSettingsId } from "@loft/domain/settingsLinks";
import { ThreadId } from "@loft/domain/Thread";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { OpenTabsContext } from "@loft/plugin/host/clientContexts";
import type { OpenTabs } from "@loft/plugin/host/clientContexts";
import { LinesContext } from "@loft/plugin/host/contexts";
import { Services } from "@loft/plugin/host/services";
import type { Lines } from "@loft/plugin/web/Lines";
import { Tabs } from "@loft/plugin/client/Tabs";
import * as Context from "effect/Context";
import { OpenMentionContext } from "@loft/ui/MentionChip";
import { besideButtons } from "@loft/ui/titleBar";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { useNavigate } from "@tanstack/react-router";
import type * as Schema from "effect/Schema";
import { useMemo } from "react";
import type { ReactNode } from "react";

import { projectWork, toRow, useOpenSettingsTarget } from "#/components/frame/SettingsLink.tsx";
import { composers } from "@loft/client/message/composers";
import { useRowsOfPhone } from "#/components/frame/appRows.ts";
import { Bar } from "#/components/phone/Bar.tsx";
import { HeadTitle } from "#/components/phone/HeadTitle.tsx";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { pageOf, pathOf, TabsArePagesContext } from "#/components/plugins/tabPages.ts";
import { wantedLines } from "#/dock/wanted.ts";
import { mentionOf, tabNow, usePlugins, useTabOf } from "#/plugins/plugins.ts";
import { useShownZone } from "@loft/client/finding/shownZone";
import { ZoneHereContext } from "@loft/plugin/host/zoneHere";
import { TabViews } from "@loft/client/views/provided";

const NONE: ReadonlyArray<TabAddress> = [];
const NO_TABS: OpenTabs = { get: () => NONE, subscribe: () => () => undefined };

/** What tabs are where there is no project: each is a page. */
function useTabsAsPages(here: string): Tabs["Service"] {
  const navigate = useNavigate();
  return useMemo(() => {
    const go = (address: TabAddress, replace = false) =>
      Effect.sync(() => {
        if (tabNow(address)?.page !== undefined) {
          void navigate({ ...pageOf(address), replace });
        }
      });
    return {
      open: (address) => go(address),
      replace: (_address, next) => go(next, true),
      toggle: (address) => go(address),
      close: () => Effect.void,
      offer: () => Effect.void,
      isActive: (address) => Effect.succeed(JSON.stringify(address) === here),
    };
  }, [navigate, here]);
}

/** What somebody says of lines there goes into a new thread. */
function useLinesHere(): Lines {
  const navigate = useNavigate();
  return useMemo(
    () => ({
      comments: composers.lineCommentsWith(() => {
        void navigate({ to: "/", search: {} });
      }),
      wanted: wantedLines,
    }),
    [navigate],
  );
}

interface TabPageProps {
  readonly plugin: PluginId;
  readonly tab: string;
  readonly params: Schema.Json;
}

/** A plugin's tab as a page of its own, for what is of no project. */
export function TabPage(address: TabPageProps) {
  const { plugin, params } = address;
  const key = JSON.stringify(address);
  const tab = useTabOf(address);
  const areKnown = usePluginInfos() !== undefined;
  const tabs = useTabsAsPages(key);
  const lines = useLinesHere();
  const services = useMemo(() => Context.make(Tabs, tabs), [tabs]);
  const start = useStart();
  const navigate = useNavigate();
  const openSetting = useOpenSettingsTarget();
  const { contributed } = usePlugins();
  const isPhone = useIsPhone();
  const isInBar = useRowsOfPhone().bar.some(({ id }) => id === pathOf(address));
  const zoneId = useShownZone()?.id;
  if (tab?.page === undefined) {
    // Plugins are there a moment after the page.
    return areKnown && contributed.length > 0 ? (
      <p className="m-auto p-8 text-center text-sm text-muted-foreground">
        This is from the plugin {plugin}, which isn't running.
      </p>
    ) : null;
  }
  const openMention = (target: MentionTarget) => {
    if (target.plugin !== undefined) {
      const mention = mentionOf(contributed, target);
      const found = mention?.tab(target.id, undefined);
      if (mention?.row !== undefined) {
        void navigate(toRow(target.plugin, target.id));
      } else if (found !== undefined) {
        start(tabs.open(found));
      }
    } else if (target.kind === "thread") {
      void navigate({ to: "/threads/$threadId", params: { threadId: ThreadId.make(target.id) } });
    } else if (target.kind === "project") {
      void navigate(projectWork(ProjectId.make(target.id)));
    } else if (target.kind === "settings") {
      const setting = parseSettingsId(target.id);
      if (setting !== undefined) {
        openSetting(setting);
      }
    }
  };
  const { page, bar, Label } = tab;
  const content = (title: ReactNode) => (
    <PluginBoundary plugin={plugin}>
      {page({
        params,
        title,
        become: (next) => {
          start(tabs.replace(address, next));
        },
      })}
    </PluginBoundary>
  );
  return (
    <Services add={services}>
      <OpenTabsContext value={NO_TABS}>
        <LinesContext value={lines}>
          <TabsArePagesContext value={true}>
            <OpenMentionContext value={openMention}>
              <ZoneHereContext value={zoneId}>
                <TabViews key={key} tab={key}>
                  {bar === undefined || !isPhone || !isInBar ? (
                    <div className="flex min-w-0 flex-1 flex-col">
                      <header
                        ref={besideButtons}
                        className="flex min-h-(--strip-height) shrink-0 items-center border-b pt-(--room-above) ps-[max(--spacing(4),var(--room-start,0px)+--spacing(1))] pe-[calc(--spacing(2)+var(--room-end,0px))] md:min-h-12"
                      >
                        <Label params={params} projectId={undefined}>
                          {({ title, head }) =>
                            isPhone ? (
                              <HeadTitle title={title} head={head} />
                            ) : (
                              <h1 className="truncate text-sm font-medium">{title}</h1>
                            )
                          }
                        </Label>
                      </header>
                      <div className="min-h-0 flex-1">{content(null)}</div>
                    </div>
                  ) : (
                    <div data-phone-screen="" className="relative min-w-0 flex-1">
                      {content(
                        <h1 className="flex h-16 items-center px-2 text-[1.7rem] font-semibold tracking-tight">
                          {bar.title}
                        </h1>,
                      )}
                      <Bar at={pathOf(address)} />
                    </div>
                  )}
                </TabViews>
              </ZoneHereContext>
            </OpenMentionContext>
          </TabsArePagesContext>
        </LinesContext>
      </OpenTabsContext>
    </Services>
  );
}
