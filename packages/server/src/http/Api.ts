import { CookieApi } from "@loft/domain/CookieApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Layer from "effect/Layer";

import { authApi, programsApi } from "../auth/api.ts";
import { ProgramSignInsLive } from "../auth/ProgramSignInsLive.ts";
import { programSignInRoutes } from "../auth/routes.ts";
import { signInsApi } from "../credentials/api.ts";
import { keychainApi } from "../keychain/api.ts";
import { developerModeApi } from "../updates/api.ts";
import { connectionsRoute } from "../credentials/routes.ts";
import { computerRoutes } from "../environments/routes.ts";
import { eventHookRoute } from "../events/routes.ts";
import { fileRoutes } from "../files/routes.ts";
import { mcpRoutes } from "../mcp/routes.ts";
import { outsideRoutes } from "../outside/routes.ts";
import { pluginRoutes } from "../plugins/routes.ts";
import { skillRoutes } from "../skills/routes.ts";
import { sshRoutes } from "../ssh/routes.ts";
import { terminalRoute } from "../terminals/routes.ts";
import { apartRoute } from "./apartRoute.ts";
import { backRoutes } from "./backRoutes.ts";
import { guard } from "./guard.ts";
import { healthRoute } from "./healthRoute.ts";
import { rpcRoutes } from "./rpcRoutes.ts";
import { signOuts } from "./signOuts.ts";
import { webRoutes } from "./webRoutes.ts";

/** Whatever is added here is behind the guard. */
export const ApiLive = Layer.mergeAll(
  signOuts,
  rpcRoutes,
  pluginRoutes,
  HttpApiBuilder.layer(CookieApi).pipe(
    Layer.provide([authApi, programsApi, signInsApi, keychainApi, developerModeApi]),
  ),
  terminalRoute,
  fileRoutes,
  skillRoutes,
  mcpRoutes,
  computerRoutes,
  connectionsRoute,
  eventHookRoute,
  outsideRoutes,
  programSignInRoutes,
  sshRoutes,
  healthRoute,
  apartRoute,
  backRoutes,
  webRoutes,
).pipe(Layer.provide(ProgramSignInsLive), Layer.provide(guard.layer));
