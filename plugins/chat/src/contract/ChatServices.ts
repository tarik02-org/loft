import { Opening } from "@loft/plugin/Opening";
import type { Icon } from "@loft/plugin/web/Tab";
import type { ComponentType } from "react";

import type { ConnectionId } from "./Chat.ts";

export interface ChatAction {
  /** `Change…` */
  readonly label: string;
  readonly icon: Icon;
  readonly destructive?: boolean;
  readonly Dialog: ComponentType<{ readonly connectionId: ConnectionId; readonly onClose: () => void }>;
}

/** How a service looks among the connections in the settings, where it has a page of its own. */
export interface ChatServiceLook {
  /** For people: `Slack`. Its connections begin with the ID of its plugin. */
  readonly name: string;
  readonly icon: Icon;
  /** Adds a connection. */
  readonly Add: ComponentType<{ readonly onClose: () => void }>;
  /** What else can be done with a connection than with any other, such as to take it away: in the menu of its row. */
  readonly actions: ReadonlyArray<ChatAction>;
  /** Has a person put a connection into another zone, in its dialog. */
  readonly Zone?: ComponentType<{ readonly connectionId: ConnectionId }>;
  /** What helps a person with one that does not work, below the words of its `state`. It draws nothing otherwise. */
  readonly Trouble?: ComponentType<{ readonly connectionId: ConnectionId }>;
}

/** Where the plugins of services add how they look: `ChatServices.add({ … })` in the layer of their `web/`. */
export class ChatServices extends Opening<ChatServices, ChatServiceLook>()("chat/ChatServices") {}
