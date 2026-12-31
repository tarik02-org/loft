import { ask } from "@loft/database/Store";
import { Keychain } from "@loft/plugin/server/Keychain";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";

import { PortalRpcs } from "../PortalRpcs.ts";
import { PLUGIN } from "../topics.ts";
import { CraftsLive } from "./Crafts.ts";
import { DomainLive } from "./DomainLive.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { PortalsLive } from "./PortalsLive.ts";
import { PortalStore } from "./PortalStore.ts";
import { PortalStoreLive } from "./PortalStoreLive.ts";
import { tools } from "./tools.ts";

const secrets = Keychain.addMade(
  Effect.map(PortalStore, (store) => ({
    sealed: {
      what: "Secrets of portals",
      columns: ["portals.secret"],
      list: Effect.map(ask(store.all), (all) => all.map(({ id, sealed }) => ({ name: id, sealed }))),
    },
  })),
);

/** Ports of environments, and pages that agents have made, under public addresses of their own. */
export const portalPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "Portal",
  description: "Shares a dev server or a craft at its own address.",
  tables: { migrations, topics },
  layer: Layer.mergeAll(tools, secrets, Layer.provide(answers(PortalRpcs), handlers)).pipe(
    Layer.provideMerge(DomainLive),
    Layer.provideMerge(PortalsLive),
    Layer.provideMerge(PortalStoreLive),
    Layer.provideMerge(CraftsLive),
    Layer.provide(Digest.layerWebCrypto),
  ),
});

export default portalPlugin;
