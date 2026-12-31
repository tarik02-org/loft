import { makeAdded } from "@loft/plugin/Opening";
import type { Added } from "@loft/plugin/Opening";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { WaysOut } from "../contract/WaysOut.ts";
import type { PluginWaysOut } from "../contract/WaysOut.ts";

/** What other plugins have for browsers to go out through, as long as they run. */
export class WaysAdded extends Context.Service<
  WaysAdded,
  { readonly all: Effect.Effect<ReadonlyArray<Added<PluginWaysOut>>> }
>()("@loft/plugin-aperture/server/WaysAdded") {}

export const WaysAddedLive = Layer.unwrap(
  Effect.map(makeAdded<PluginWaysOut>(), ({ add, all }) =>
    Layer.merge(Layer.succeed(WaysOut, { add }), Layer.succeed(WaysAdded, { all })),
  ),
);
