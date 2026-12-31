import { PluginRpcs } from "@loft/domain/PluginRpcs";
import * as Effect from "effect/Effect";

import { Caller } from "../auth/Auth.ts";
import { SignedIn } from "../http/SignedIn.ts";
import { Plugins } from "./Plugins.ts";

export const pluginRpcs = PluginRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const plugins = yield* Plugins;
    return PluginRpcs.of({
      "plugins.watch": () => plugins.infos,
      "plugins.open": ({ file }) => plugins.open(file),
      "plugins.find": ({ source }) => plugins.find(source),
      "plugins.take": ({ build, publisher }) =>
        Effect.flatMap(Caller, ({ identity }) =>
          plugins.take(build, { publisher, isPerson: identity?._tag === "Session" }),
        ),
      "plugins.distrust": ({ fingerprint }) => plugins.distrust(fingerprint),
      "plugins.updateItself": ({ id, isOn }) => plugins.updateItself(id, isOn),
      "plugins.keep": ({ id, isOn }) => plugins.keep(id, isOn),
      "plugins.remove": ({ id }) => plugins.remove(id),
      "plugins.turn": ({ id, isOn }) => plugins.turn(id, isOn),
      "plugins.data": ({ id }) => plugins.data(id),
      "plugins.erase": ({ id }) => plugins.erase(id),
    });
  }),
);
