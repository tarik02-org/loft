import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { ServerPlugin } from "@loft/plugin/server/ServerPlugin";
import { piPlugin } from "@loft/plugin-pi/server/plugin";
import * as Clock from "effect/Clock";
import * as ConfigProvider from "effect/ConfigProvider";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";

import { installedPlugins } from "../installed.ts";
import * as NodeCertificates from "../../../src/adapters/NodeCertificates.ts";
import * as NodeRsaKeys from "../../../src/adapters/NodeRsaKeys.ts";
import { ServicesLive } from "../../../src/runtime.ts";
import { DataDirectory } from "../../../src/site/DataDirectory.ts";
import { Site } from "../../../src/site/Site.ts";
import { makeSite } from "../../../src/site/SiteLive.ts";
import { withoutMinutes } from "../hastened.ts";
import { losable } from "./losable.ts";

/** Pi with its stand-in for a model. Nothing else of the server is to know that this is a demo. */
export const demoPi: ServerPlugin = {
  ...piPlugin,
  layer: Layer.provide(
    piPlugin.layer,
    ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_DEMO: "true", LOFT_DEMO_PACE: "3000" })),
  ),
};

/** Without other plugins it has those that come with Loft; Pi is there with any. */
export type ServerOptions = NonNullable<Parameters<typeof ServicesLive>[0]> & {
  readonly site?: Site["Service"];
  /** Environment variables, instead of those there are. Nothing asks models.dev unless one says where that is. */
  readonly variables?: Readonly<Record<string, string>>;
  /** Instead of `withoutMinutes`. */
  readonly clock?: Clock.Clock;
  /** Sees all that has a span. */
  readonly tracer?: Tracer.Tracer;
};

/** One server process, over a database and a data directory that outlive it. */
export const serverLayer = <Services, E>(
  {
    database,
    dataDir,
  }: {
    readonly database: Effect.Effect<Context.Context<Services | SqlClient.SqlClient>, E>;
    readonly dataDir: string;
  },
  {
    site = makeSite({ origin: undefined, port: 0 }),
    plugins = installedPlugins.filter(({ id }) => id !== piPlugin.id),
    variables = {},
    clock = withoutMinutes,
    tracer,
    ...options
  }: ServerOptions = {},
) =>
  ServicesLive({ plugins: [demoPi, ...plugins], ...options }).pipe(
    Layer.provideMerge(Layer.merge(Layer.succeed(Site, site), Layer.succeed(DataDirectory, { path: dataDir }))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          LOFT_LOCAL_ENVIRONMENT: "true",
          LOFT_MODELS_DEV_URL: "off",
          ...variables,
        }),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NodeRsaKeys.layer, NodeCertificates.layer)),
    Layer.provideMerge(Layer.effectContext(Effect.map(database, losable))),
    Layer.provide(Layer.succeed(Clock.Clock, clock)),
    Layer.provideMerge(tracer === undefined ? Layer.empty : Layer.succeed(Tracer.Tracer, tracer)),
  );
