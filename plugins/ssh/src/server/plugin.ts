import * as NodeServices from "@effect/platform-node/NodeServices";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";

import { SshRpcs } from "../SshRpcs.ts";
import { PLUGIN } from "../topics.ts";
import { ConnectionsLive } from "./ConnectionsLive.ts";
import { handlers } from "./handlers.ts";
import { HostFilesLive } from "./HostFilesLive.ts";
import { hostInstances, hostPlaces, HostsLive } from "./HostsLive.ts";
import { HostStoreLive } from "./HostStoreLive.ts";
import { migrations, topics } from "./migrations.ts";
import { requests } from "./requests.ts";
import { ShellsLive } from "./ShellsLive.ts";
import { tools } from "./tools.ts";
import { waysOut } from "./waysOut.ts";
import { WaysLive } from "./WaysLive.ts";

/** Hosts that a person looks after: an inventory, with a terminal and the files of each. */
export const sshPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "SSH",
  description: "Your SSH hosts, with terminals and files for you and your agents.",
  tables: { migrations, topics },
  layer: Layer.mergeAll(
    hostInstances,
    hostPlaces,
    waysOut,
    requests,
    tools,
    Layer.provide(answers(SshRpcs), handlers),
  ).pipe(
    Layer.provideMerge(Layer.merge(ShellsLive, HostFilesLive)),
    Layer.provideMerge(ConnectionsLive),
    Layer.provideMerge(HostsLive),
    Layer.provideMerge(WaysLive),
    Layer.provideMerge(HostStoreLive),
    Layer.provide(Digest.layerWebCrypto),
    Layer.provide(NodeServices.layer),
  ),
});

export default sshPlugin;
