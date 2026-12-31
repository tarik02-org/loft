import type { PluginId } from "@loft/domain/Plugin";
import type { Keychain } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";

import { Secrets } from "../secrets/Secrets.ts";
import { pluginPlace } from "../secrets/places.ts";

export const makePluginSecrets = Effect.map(
  Secrets,
  ({ seal, open }) =>
    /** As a plugin has them. */
    (plugin: PluginId) =>
      ({
        seal: (name, secret) => seal(secret, pluginPlace(plugin, name)),
        open: (name, sealed) => Effect.option(open(sealed, pluginPlace(plugin, name))),
      }) satisfies Partial<Keychain["Service"]>,
);
