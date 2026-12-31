import { tabOf } from "@loft/plugin/client/Tab";
import * as Schema from "effect/Schema";

import { HostId } from "../Host.ts";
import { onHost } from "../HostFile.ts";
import { PLUGIN } from "../topics.ts";

export const TERMINAL_TAB = tabOf({
  plugin: PLUGIN,
  name: "terminal",
  params: Schema.Struct({
    hostId: HostId,
    /** Each tab has a shell of its own. Without it, it is the one that the page of the host has. */
    shell: Schema.optionalKey(Schema.String),
    /** Where that begins. */
    folder: Schema.optionalKey(onHost.path),
  }),
  area: "main",
});
export const FILES_TAB = tabOf({ plugin: PLUGIN, name: "files", params: Schema.Struct({ hostId: HostId }) });
export const FILE_TAB = tabOf({
  plugin: PLUGIN,
  name: "file",
  params: Schema.Struct({ hostId: HostId, path: onHost.path }),
  area: "main",
  isLookedAt: true,
});
