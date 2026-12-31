import { PuzzleIcon } from "lucide-react";

import type { TabLabel } from "@loft/plugin/web/Tab";
import { useShortcuts } from "@loft/client/commands/context";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { replacePluginTab } from "#/dock/opening.ts";
import { useProject } from "#/components/dock/DockContext.tsx";
import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { InDock } from "#/components/dock/InDock.tsx";
import { PanelBody, useShown } from "#/components/dock/PanelBody.tsx";
import { TabFrame } from "#/components/dock/TabFrame.tsx";
import { arrangeEntries, closeEntry, linkEntry, mentionEntry, useMentionTab } from "#/components/dock/tabMenu.ts";
import { decodePluginTab } from "@loft/client/tabs/tabParams";
import { tabOf, usePlugins, useTabOf } from "#/plugins/plugins.ts";
import { useCloseTab } from "#/components/dock/useCloseTab.ts";
import { useCloseTabsEntry } from "#/components/dock/useCloseTabs.ts";
import { useReopenEntry } from "#/components/dock/useReopenTab.ts";
import { useKept } from "#/components/dock/useKept.ts";
import { useDock } from "#/dock/useDock.ts";

function PluginPanel(props: PanelProps) {
  const address = decodePluginTab(props.params);
  const project = useProject();
  const shown = useShown(props.api);
  const active = useDock(props.dock, ({ api }) => api.activePanel?.id === props.api.id);
  const { contributed } = usePlugins();
  const tab = tabOf(contributed, address);
  useKept(address, tab !== undefined, shown);
  return (
    <PanelBody {...props}>
      <InDock dock={props.dock}>
        {tab === undefined ? (
          <p className="p-8 text-center text-sm text-muted-foreground">
            This tab is from the plugin {address.plugin}, which isn't running.
          </p>
        ) : (
          <PluginBoundary plugin={address.plugin}>
            {tab.render({
              params: address.params,
              project,
              shown,
              active,
              become: (next) => {
                replacePluginTab(props.dock, address, next);
              },
            })}
          </PluginBoundary>
        )}
      </InDock>
    </PanelBody>
  );
}

/** What a tab shows may have an address that leads nowhere for others, such as an empty page of a browser. */
const forOthers = (link: string | undefined): string | undefined =>
  link !== undefined && /^https?:\/\//.test(link) ? link : undefined;

function PluginTab({ api, dock, params }: TabProps) {
  const address = decodePluginTab(params);
  const project = useProject();
  const tab = useTabOf(address);
  const mention = useMentionTab({ api, dock });
  const { closeTab } = useCloseTab(dock);
  const closeTabsEntry = useCloseTabsEntry(dock, api.id);
  const reopenEntry = useReopenEntry(dock);
  const { labelOf } = useShortcuts();
  const close = () => {
    closeTab({ api, params });
  };
  const entriesWith =
    ({ entries: own = () => [], link }: Pick<TabLabel, "entries" | "link"> = {}) =>
    () => {
      const closeForAll = tab?.closesForAll(address.params);
      return [
        ...own(),
        "separator",
        mentionEntry(mention()),
        linkEntry(forOthers(link)),
        ...arrangeEntries(dock, api.id, labelOf("tab.maximize")),
        closeEntry(api, {
          label: closeForAll === undefined ? "Close" : "Hide here",
          keys: labelOf("tab.close"),
          onSelect: close,
        }),
        closeForAll !== undefined && {
          label: "Close everywhere",
          onSelect: () => {
            closeTab({ api, params }, closeForAll);
          },
        },
        closeTabsEntry(),
        reopenEntry(),
      ] as const;
    };
  const frame = { api, dock, onClose: close };
  return tab === undefined ? (
    <TabFrame {...frame} title={address.plugin} icon={<PuzzleIcon />} entries={entriesWith()} />
  ) : (
    <tab.Label params={address.params} projectId={project.id}>
      {({ entries, link, ...label }) => (
        <TabFrame
          {...frame}
          {...label}
          link={forOthers(link)}
          entries={entriesWith({ ...(entries === undefined ? {} : { entries }), link })}
          own={entries}
        />
      )}
    </tab.Label>
  );
}

export const PLUGIN: DockTab = {
  Panel: PluginPanel,
  goesOn: false,
  Tab: PluginTab,
  mention: (params, { contributed, label, projectId }) => {
    const address = decodePluginTab(params);
    const target = tabOf(contributed, address)?.mention(address.params, projectId);
    return target === undefined ? undefined : { ...target, label };
  },
};
