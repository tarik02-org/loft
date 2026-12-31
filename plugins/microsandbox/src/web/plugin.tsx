import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Client } from "../client/client.ts";
import { microsandboxClient } from "../client/plugin.ts";
import { MARK } from "./mark.ts";
import { AddServerDialog } from "./dialog.ts";
import { ServerRow } from "./Servers.tsx";

/** The servers with microsandbox, on the page of environments. */
export const microsandboxWebPlugin = WebPlugin.drawn(microsandboxClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) =>
      EnvironmentServers.add({
        title: "microsandbox",
        icon: MARK,
        words: "kvm linux install",
        Add: (props) => <AddServerDialog client={client} {...props} />,
        Row: (props) => <ServerRow client={client} {...props} />,
      }),
    ),
  ),
});

export default microsandboxWebPlugin;
