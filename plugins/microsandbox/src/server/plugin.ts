import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { MicrosandboxRpcs } from "../MicrosandboxRpcs.ts";
import { PLUGIN } from "../Server.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { RUNTIME } from "../Runtime.ts";
import type { Runtime } from "../Runtime.ts";
import { ProgramStoreLive } from "./ProgramStoreLive.ts";
import { RuntimesLive } from "./Runtimes.ts";
import { heard, ServersLive } from "./ServersLive.ts";
import { updates } from "./updates.ts";

/** Environments as small virtual machines, on servers of one's own. */
export const makeMicrosandbox = (runtime: Runtime) =>
  ServerPlugin.make({
    id: PLUGIN,
    name: "microsandbox",
    description:
      "Creates sandboxes from templates, as small virtual machines on your own Linux servers with KVM, Macs and PCs.",
    leaves:
      "Its program and sandboxes stay on your servers. To remove them too, turn the plugin on and remove the servers under Environments first.",
    tables: { migrations, topics },
    layer: Layer.mergeAll(heard, updates, Layer.provide(answers(MicrosandboxRpcs), handlers)).pipe(
      Layer.provideMerge(ServersLive),
      Layer.provide(ProgramStoreLive),
      Layer.provideMerge(RuntimesLive(runtime)),
    ),
  });

export const microsandboxPlugin = makeMicrosandbox(RUNTIME);

export default microsandboxPlugin;
