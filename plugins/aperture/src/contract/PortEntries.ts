import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { Opening } from "@loft/plugin/Opening";
import type { Icon } from "@loft/plugin/web/Tab";
import type { ComponentType } from "react";

export interface PortEntryProps {
  readonly projectId: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly port: number;
  readonly onClose: () => void;
}

/** Something to do with a port of an environment, in its menu in the card beside a thread. */
export interface PortEntry {
  /** With three dots, as it asks for more. */
  readonly label: string;
  readonly icon: Icon;
  readonly Dialog: ComponentType<PortEntryProps>;
}

export class PortEntries extends Opening<PortEntries, PortEntry>()("aperture/PortEntries") {}
