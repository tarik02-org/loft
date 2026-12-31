import type { ShownProvider } from "@loft/domain/Machine";
import type { ComponentType } from "react";

import { Opening } from "../Opening.ts";
import type { Icon } from "./Tab.tsx";

/** Servers of one kind, on which Loft makes environments. */
export interface EnvironmentServerKind {
  /** What people call it: `microsandbox`. */
  readonly title: string;
  readonly icon: Icon;
  /** What else it is found by. */
  readonly words?: string;
  /** Adds one more of them. */
  readonly Add: ComponentType<{ readonly onClose: () => void }>;
  /** One that is there, which is a provider of the plugin: a `ProviderRow` with what only the plugin knows of it. */
  readonly Row: ComponentType<{ readonly provider: ShownProvider }>;
}

/** Servers that people add for Loft to make environments on. They are on the page of environments. */
export class EnvironmentServers extends Opening<EnvironmentServers, EnvironmentServerKind>()(
  "@loft/plugin/web/EnvironmentServers",
) {}
