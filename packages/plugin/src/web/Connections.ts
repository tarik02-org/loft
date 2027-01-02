import type { ConnectionState } from "@loft/domain/ConnectionStatus";
import type { CredentialRef } from "@loft/domain/Credential";
import type { PluginId } from "@loft/domain/Plugin";
import type { Zones } from "@loft/domain/Zones";
import { createContext } from "react";
import type { ComponentType, ReactNode } from "react";

import type { PlaceOption } from "../client/PlaceOptions.ts";
import { Opening } from "../Opening.ts";
import type { SettingsPage } from "./SettingsPage.ts";
import type { Icon } from "./Tab.tsx";

/** What something outside of Loft is connected for, by which people look for it. */
export type ConnectedFor = "coding" | "chats" | "browsers" | "passwords" | "mcp" | "hosts" | "clusters" | "other";

/** Those of a login that threads use it by, or its own. */
export type InZones = CredentialRef | Zones;

/** Something that is connected: a row where there are several services, which leads to its own. */
export interface Connected {
  /** The key of its row on the page of its service. */
  readonly key: string;
  /** What people call it, which is mostly the service: `GitHub`. */
  readonly title: string;
  /** Short name of this connection for direct navigation in the service rail (e.g. `@loft_bot`). */
  readonly name?: string | undefined;
  /** What tells it from others: `octo-mira`. */
  readonly detail?: string | undefined;
  /** The zones whose threads may use it: for another one, the page does not have it. */
  readonly inZones: InZones;
  /** How it does; all is well without it. */
  readonly state?: ConnectionState | undefined;
  /** How many items here wait for the person (e.g. new groups, link account). */
  readonly waiting?: number | undefined;
  /** In place of that of the service. */
  readonly icon?: Icon | undefined;
  /** What else it is found by. */
  readonly words?: string | undefined;
}

/** Something that can be connected: what "Add…" offers. */
export interface Connectable {
  readonly key: string;
  readonly title: string;
  readonly icon: Icon;
}

export interface KnownConnections {
  /** `undefined` until that is known. */
  readonly connected: ReadonlyArray<Connected> | undefined;
  readonly offered: ReadonlyArray<Connectable>;
}

export interface ConnectionsKnownProps {
  /** Whether somebody looks at the rows. Else what takes others time to answer is not asked for. */
  readonly isLookedAt: boolean;
  readonly children: (known: KnownConnections) => ReactNode;
}

/** A service that the plugin connects Loft with. Its `body` is all of the page while no other service is for the same. */
export interface ConnectionService extends SettingsPage {
  /** What links call it, where that is not the plugin's own ID: a plugin with several has another for each. */
  readonly id?: PluginId;
  readonly for: ConnectedFor;
  /** What one chooses of it in each place, once something is connected: on its page, and in the settings of a project. */
  readonly choices?: ReadonlyArray<PlaceOption>;
  /** Draws `children` with what is connected, and what can be. The search finds the rows by it too. */
  readonly Known: ComponentType<ConnectionsKnownProps>;
  /** Connects one of those that are offered. */
  readonly Add: ComponentType<{ readonly which: string; readonly onClose: () => void }>;
  /** Full-page view for one connected item (such as a chat bot's rules studio), opened directly from the service rail. */
  readonly Item?: ComponentType<{ readonly itemKey: string }>;
}

/** What the plugin connects Loft with: accounts and servers outside of it that agents work with. */
export class Connections extends Opening<Connections, ConnectionService>()("@loft/plugin/web/Connections") {}

/** Opens the full-page `Item` view of a connection inside the Connections page, when one is rendered there. */
export const OpenConnectionItemContext = createContext<((itemKey: string) => void) | undefined>(undefined);
