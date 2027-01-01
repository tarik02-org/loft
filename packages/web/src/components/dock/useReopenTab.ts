import { useShortcuts } from "@loft/client/commands/context";
import { threadDraftsOf } from "@loft/client/drafts/threadDrafts";
import { knownNow } from "@loft/client/queries/together";
import type { ProjectId } from "@loft/domain/Project";
import { useDraftStore } from "@loft/plugin/client/drafts";
import { useStart } from "@loft/plugin/client/start";
import { orTell } from "@loft/plugin/client/tell";
import { usePlaceStore } from "@loft/plugin/client/view";
import type { ListedStore, ViewStore } from "@loft/plugin/client/view";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import { RotateCcwIcon } from "lucide-react";

import { useProject } from "#/components/dock/DockContext.tsx";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { closedTabsIn, keepClosedTabs } from "#/dock/closedTabs.ts";
import type { ClosedTab } from "#/dock/closedTabs.ts";
import { bringTabsBack, isTabOpen, pluginTabId } from "#/dock/opening.ts";
import { tabNow } from "#/plugins/plugins.ts";

interface Around {
  readonly dock: Arrangement;
  readonly projectId: ProjectId;
  readonly store: ViewStore;
  readonly drafts: ListedStore;
}

/** As far as it is known without asking anybody. */
function mayComeBack({ dock, projectId, drafts }: Around, tab: ClosedTab): boolean {
  if (isTabOpen(dock, tab)) {
    return false;
  }
  switch (tab.component) {
    case "thread":
    case "turnDiff":
    case "context": {
      const { threadId } = tab.params;
      return (knownNow().threads.find(({ id }) => id === threadId)?.projectId ?? projectId) === projectId;
    }
    case "draft": {
      const { draftId } = tab.params;
      // It may have been sent or thrown away since.
      return (
        draftId === undefined ||
        threadDraftsOf(drafts)
          .getState()
          .some(({ id, isStarting, isStarted }) => id === draftId && !isStarting && !isStarted)
      );
    }
    case "plugin":
      return tabNow(tab.params) !== undefined;
    case "terminal":
    case "file":
    case "files":
      return true;
  }
}

/** The one to show for it; nothing if it cannot come back. */
const backOf = Effect.fnUntraced(function* (
  around: Around,
  tab: ClosedTab,
): Effect.fn.Return<ClosedTab | undefined, Reason> {
  if (!mayComeBack(around, tab)) {
    return undefined;
  }
  if (tab.component === "plugin") {
    const params = yield* tabNow(tab.params)?.comesBack(tab.params.params, around.projectId) ?? Effect.undefined;
    const back = params && { ...tab, id: pluginTabId(params), params };
    return back === undefined || isTabOpen(around.dock, back) ? undefined : back;
  }
  return tab;
});

const TOGETHER = { concurrency: "unbounded" } as const;

/** Takes those of the last press of which one can come back, and forgets those that it passes over. */
const takeLast = Effect.fnUntraced(function* (around: Around) {
  const { store } = around;
  for (;;) {
    const all = closedTabsIn(store);
    const last = all.at(-1);
    if (last === undefined) {
      return [];
    }
    // At once: whoever presses again while this is asked for wants the one before.
    keepClosedTabs(store, all.slice(0, -1));
    const back = yield* Effect.tapError(
      Effect.forEach(last, (tab) => backOf(around, tab), TOGETHER),
      () =>
        Effect.sync(() => {
          keepClosedTabs(store, [...closedTabsIn(store), last]);
        }),
    );
    const tabs = back.filter((tab) => tab !== undefined);
    if (tabs.length > 0) {
      return tabs;
    }
  }
});

/** Brings back the tab that was closed last, or all that went with it, and passes over those that cannot come back. */
export function useReopenTab(dock: Arrangement) {
  const { id: projectId } = useProject();
  const store = usePlaceStore();
  const drafts = useDraftStore();
  const start = useStart();
  const around = { dock, projectId, store, drafts };
  return {
    canReopen: () => closedTabsIn(store).some((tabs) => tabs.some((tab) => mayComeBack(around, tab))),
    reopen: () => {
      start(
        takeLast(around).pipe(
          Effect.map((tabs) => {
            bringTabsBack(dock, tabs);
          }),
          orTell("Couldn't reopen the tab"),
        ),
      );
    },
  };
}

/** The same for the menu of a tab. */
export function useReopenEntry(dock: Arrangement): () => MenuEntry {
  const { canReopen, reopen } = useReopenTab(dock);
  const { labelOf } = useShortcuts();
  return () =>
    canReopen() && {
      label: "Reopen closed tab",
      icon: RotateCcwIcon,
      keys: labelOf("tab.reopen"),
      onSelect: reopen,
    };
}
