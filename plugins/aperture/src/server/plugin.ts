import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { SignIns } from "@loft/plugin/server/SignIns";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { BrowsersLive } from "./BrowsersLive.ts";
import { BrowserStoreLive } from "./BrowserStoreLive.ts";
import { Answered, handlers } from "./handlers.ts";
import { PortsLive } from "./PortsLive.ts";
import { PortStoreLive } from "./PortStoreLive.ts";
import { mentions } from "./mentions.ts";
import { migrations, topics } from "./migrations.ts";
import { ServersLive, serverInstances } from "./ServersLive.ts";
import { ServerStoreLive } from "./ServerStoreLive.ts";
import { apertureService } from "./service.ts";
import { FillingLive } from "./Filling.ts";
import { TabsLive } from "./TabsLive.ts";
import { TabStoreLive } from "./TabStoreLive.ts";
import { splits } from "./splitting.ts";
import { tools } from "./tools.ts";
import { TunnelsLive } from "./TunnelsLive.ts";
import { WaysOut } from "../contract/WaysOut.ts";
import { WaysAddedLive } from "./WaysAdded.ts";
import { WaysLive } from "./WaysLive.ts";
import { WayStoreLive } from "./WayStoreLive.ts";

/** Browsers that people and agents use together, as sessions of an Aperture server. */
export const aperturePlugin = ServerPlugin.make({
  id: "aperture",
  name: "Aperture",
  description: "Browsers in tabs, on an Aperture server, for you and for agents.",
  tables: { migrations, topics },
  gives: [WaysOut],
  layer: Layer.mergeAll(
    SignIns.add(apertureService),
    Layer.provide(tools, NodeCrypto.layerDigest),
    mentions,
    serverInstances,
    splits,
    Layer.provide(answers(Answered), handlers),
  ).pipe(
    Layer.provideMerge(FillingLive),
    Layer.provideMerge(TabsLive),
    Layer.provideMerge(TunnelsLive),
    Layer.provideMerge(PortsLive),
    Layer.provideMerge(BrowsersLive),
    Layer.provideMerge(WaysLive),
    Layer.provideMerge(WaysAddedLive),
    Layer.provideMerge(ServersLive),
    Layer.provide([ServerStoreLive, BrowserStoreLive, TabStoreLive, PortStoreLive, WayStoreLive]),
  ),
});

export default aperturePlugin;
