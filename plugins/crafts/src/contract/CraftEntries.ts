import type { ProjectId } from "@loft/domain/Project";
import { Opening } from "@loft/plugin/Opening";
import type { Icon } from "@loft/plugin/web/Tab";
import type { ComponentType, ReactNode } from "react";

import type { CraftId } from "./CraftId.ts";

export interface CraftEntryProps {
  readonly projectId: ProjectId;
  readonly craftId: CraftId;
  readonly title: string;
  readonly onClose: () => void;
}

/** Something to do with a craft that an agent has shown, in the menu of its tab. */
export interface CraftEntry {
  /** With three dots, as it asks for more. */
  readonly label: string;
  readonly icon: Icon;
  /** Draws `children` with whether that can be done now: without it, the menu says nothing of it. */
  readonly IsThere: ComponentType<{ readonly children: (isThere: boolean) => ReactNode }>;
  readonly Dialog: ComponentType<CraftEntryProps>;
}

export class CraftEntries extends Opening<CraftEntries, CraftEntry>()("crafts/CraftEntries") {}
