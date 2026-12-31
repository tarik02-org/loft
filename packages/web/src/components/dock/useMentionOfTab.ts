import type * as Project from "@loft/domain/Project";
import { useCallback } from "react";

import { useShells } from "@loft/client/queries/terminals";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { tabNamed } from "#/components/dock/tabs.ts";
import { useDockEvent } from "#/dock/useDockEvent.ts";
import { usePlugins } from "#/plugins/plugins.ts";
import { draggedMention, TAKES_TABS } from "#/dock/tabMentions.ts";
import type { MentionOfTab } from "#/dock/tabMentions.ts";

/** What each tab is in a message, and keeps the dock from taking one that is dragged into a message field. */
export function useMentionOfTab(dock: Arrangement | undefined, projectId: Project.ProjectId): MentionOfTab {
  const shells = useShells(projectId);
  const { contributed } = usePlugins();
  const mentionOfTab = useCallback<MentionOfTab>(
    (panelId) => {
      const panel = dock?.api.getPanel(panelId);
      if (panel === undefined) {
        return undefined;
      }
      return tabNamed(panel.api.component)?.mention?.(panel.params, {
        projectId,
        label: panel.title ?? "",
        shells: shells ?? [],
        contributed,
      });
    },
    [dock, contributed, shells, projectId],
  );
  useDockEvent(dock?.api.onWillShowOverlay, (event) => {
    const { target } = event.nativeEvent;
    if (
      target instanceof Element &&
      target.closest(`[${TAKES_TABS}]`) !== null &&
      draggedMention(mentionOfTab) !== undefined
    ) {
      event.preventDefault();
    }
  });
  return mentionOfTab;
}
