import { Connections } from "@loft/plugin/web/Connections";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Client } from "../client/client.ts";
import { bitwardenClient } from "../client/plugin.ts";
import { VaultsKnown } from "./VaultsKnown.tsx";
import { MARK } from "./mark.ts";
import { within } from "./queries.ts";

const Vaults = later(() => import("./Vaults.tsx").then((file) => file.Vaults));
const AddVaultDialog = dialogLater(() => import("./Vaults.tsx").then((file) => file.AddVaultDialog));

/** The Bitwardens, among the connections in the settings. */
export const bitwardenWebPlugin = WebPlugin.drawn(bitwardenClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) => {
      const inIt = within(client);
      return Connections.add({
        title: "Bitwarden",
        icon: MARK,
        words: "passwords logins ssh keys vault vaultwarden unlock",
        for: "passwords",
        Known: (props) => inIt(<VaultsKnown {...props} />),
        Add: (props) => inIt(<AddVaultDialog {...props} />),
        body: () => inIt(<Vaults />),
      });
    }),
  ),
});

export default bitwardenWebPlugin;
