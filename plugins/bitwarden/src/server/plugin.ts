import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { BitwardenRpcs } from "../BitwardenRpcs.ts";
import { PLUGIN } from "../Vault.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { VaultPlacesLive } from "./places.ts";
import { ProgramLive } from "./Program.ts";
import { sealed, VaultsLive } from "./VaultsLive.ts";

/** Logins, SSH keys and notes of a Bitwarden, beside those of Loft's own keychain. */
export const bitwardenPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "Bitwarden",
  description: "Logins, SSH keys and notes from Bitwarden's cloud or your own server, for agents and browsers.",
  tables: { migrations, topics },
  layer: Layer.merge(sealed, Layer.provide(answers(BitwardenRpcs), handlers)).pipe(
    Layer.provideMerge(VaultPlacesLive),
    Layer.provideMerge(VaultsLive),
    Layer.provide(ProgramLive),
  ),
});

export default bitwardenPlugin;
