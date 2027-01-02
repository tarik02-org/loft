import type { SettingsPageName } from "@loft/domain/SettingsPlace";
import type { ConnectedFor } from "@loft/plugin/web/Connections";
import type { Icon } from "@loft/plugin/web/Tab";
import {
  ApertureIcon,
  CableIcon,
  GitBranchIcon,
  LockIcon,
  MessagesSquareIcon,
  ServerIcon,
  ShipWheelIcon,
} from "lucide-react";

import { MCP_MARK } from "@loft/ui/mcpMark";

/** What people connect things for. Each has a page. */
export interface Kind {
  readonly for: ConnectedFor;
  /** What links call its page. */
  readonly name: SettingsPageName;
  readonly title: string;
  readonly icon: Icon;
  readonly words: string;
}

/** In the order of the list. */
export const KINDS: ReadonlyArray<Kind> = [
  {
    for: "coding",
    name: "coding",
    title: "Coding",
    icon: GitBranchIcon,
    words: "git issues code hosts repositories pull requests merge requests trackers tickets tasks",
  },
  { for: "chats", name: "chats", title: "Chats", icon: MessagesSquareIcon, words: "messengers bots" },
  // By the name of the only one there is.
  { for: "browsers", name: "browsers", title: "Aperture", icon: ApertureIcon, words: "browsers web" },
  { for: "passwords", name: "passwords", title: "Passwords", icon: LockIcon, words: "logins vaults" },
  { for: "mcp", name: "mcp", title: "MCP", icon: MCP_MARK, words: "servers tools" },
  // By the name of the only one there is.
  { for: "hosts", name: "hosts", title: "SSH", icon: ServerIcon, words: "ssh servers machines sftp jump bastion" },
  { for: "clusters", name: "clusters", title: "Kubernetes", icon: ShipWheelIcon, words: "clusters k8s kubectl flux" },
  { for: "other", name: "other", title: "Other", icon: CableIcon, words: "services" },
];
