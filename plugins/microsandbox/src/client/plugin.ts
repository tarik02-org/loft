import { Addresses } from "@loft/plugin/client/Addresses";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { RELEASES, RELEASES_OPTION } from "../Runtime.ts";
import { PLUGIN } from "../Server.ts";
import { Client, makeClient } from "./client.ts";

/** What the app knows of the plugin, however it is drawn. */
export const microsandboxClient = ClientPlugin.make({
  id: PLUGIN,
  name: "microsandbox",
  description: "Your own servers for sandboxes.",
  layer: Layer.merge(
    Layer.effect(Client, makeClient),
    Addresses.add({
      name: RELEASES_OPTION,
      title: "Download from",
      hint: "A mirror of microsandbox's releases on GitHub. Loft downloads them from there for your servers and checks them.",
      usual: RELEASES,
    }),
  ),
});
