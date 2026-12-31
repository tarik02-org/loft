import { Addresses } from "@loft/plugin/client/Addresses";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { RELEASES, RELEASES_OPTION } from "../releases.ts";
import { PLUGIN } from "../Vault.ts";
import { Client, makeClient } from "./client.ts";

/** What the app knows of the plugin, however it is drawn. */
export const bitwardenClient = ClientPlugin.make({
  id: PLUGIN,
  name: "Bitwarden",
  description: "Logins from Bitwarden.",
  layer: Layer.merge(
    Layer.effect(Client, makeClient),
    Addresses.add({
      name: RELEASES_OPTION,
      title: "Download from",
      hint: "A mirror of Bitwarden's releases on GitHub. Loft downloads the program that opens vaults from there and checks it.",
      usual: RELEASES,
    }),
  ),
});
