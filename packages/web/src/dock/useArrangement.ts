import type { Aside } from "@loft/client/tabs/asides";
import type { DockviewGroupPanel } from "dockview-react";
import { useStore } from "zustand";

import { maximizedIn } from "#/dock/Arrangement.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";

/** How a tab differs from others in its strip. */
export const useTabMark = ({ store }: Arrangement, id: string): "preview" | "marked" | undefined =>
  useStore(store, ({ previews, marked }) => (marked.has(id) ? "marked" : previews.has(id) ? "preview" : undefined));

export const useMaximized = ({ store }: Arrangement, group: DockviewGroupPanel) =>
  useStore(store, (state) => maximizedIn(state, group));

/** Which groups are in sight is dockview's to say. The store tells when that has changed. */
export const useAside = ({ store, stateOf }: Arrangement, aside: Aside) => useStore(store, () => stateOf(aside));

/** Whether the strip of a group has the buttons for the side and the bottom. */
export const useIsCorner = ({ store }: Arrangement, { id }: DockviewGroupPanel) =>
  useStore(store, ({ corner }) => corner === id);
