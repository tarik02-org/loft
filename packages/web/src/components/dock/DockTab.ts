import type { Mention } from "@loft/domain/Mention";
import type * as Project from "@loft/domain/Project";
import type { Terminal } from "@loft/domain/Terminal";
import type { IDockviewPanelHeaderProps, IDockviewPanelProps } from "dockview-react";
import type { ComponentType } from "react";

import type { OfDock } from "#/components/dock/DockContext.tsx";
import type { Contributed } from "@loft/plugin/host/contributed";

export type PanelProps = IDockviewPanelProps & OfDock;
export type TabProps = IDockviewPanelHeaderProps & OfDock;

interface MentionAround {
  readonly projectId: Project.ProjectId;
  /** The title that the tab has now. */
  readonly label: string;
  readonly shells: ReadonlyArray<Terminal>;
  readonly contributed: ReadonlyArray<Contributed>;
}

/** All that is particular to a kind of tab, but for where it opens: `tabKinds.ts`. */
export interface DockTab {
  readonly Panel: ComponentType<PanelProps>;
  /** What is in the strip: icon, title and menu. */
  readonly Tab: ComponentType<TabProps>;
  /** Whether it goes on for a while as its project is left, for who comes back. Not where that takes much, or nobody knows. */
  readonly goesOn: boolean;
  /** What it is in a message; nothing where it cannot be in one. */
  readonly mention: ((params: unknown, around: MentionAround) => Mention | undefined) | undefined;
}
