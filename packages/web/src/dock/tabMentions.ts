import type { Mention } from "@loft/domain/Mention";
import { createContext } from "react";

/** What a message speaks of when a tab is put into it, by the ID of the tab; nothing for one that cannot be. */
export type MentionOfTab = (panelId: string) => Mention | undefined;
export const TabMentionContext = createContext<MentionOfTab>(() => undefined);

/** Marks what tabs can be dropped into, where the dock must not take them. */
export const TAKES_TABS = "data-takes-tabs";

/** What of a dock is dragged: a tab, or a whole group without an ID. */
interface Dragged {
  readonly panelId: string | null;
}
let draggedNow = (): Dragged | undefined => undefined;

/** Called by the dock as it is loaded. The start page has none, and message fields that ask all the same. */
export const tellDragged = (tell: () => Dragged | undefined): void => {
  draggedNow = tell;
};

/** Whether tabs of the dock are dragged now. */
export const isDraggingTab = (): boolean => draggedNow() !== undefined;

/** Of the tab that is dragged now. A whole group of tabs is none. */
export function draggedMention(mentionOf: MentionOfTab): Mention | undefined {
  const panelId = draggedNow()?.panelId;
  return panelId === undefined || panelId === null ? undefined : mentionOf(panelId);
}
