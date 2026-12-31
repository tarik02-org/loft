import { Calls } from "@loft/plugin/client/Calls";
import * as ClientPlugin from "@loft/plugin/client/ClientPlugin";
import * as Layer from "effect/Layer";

import { ABOUT } from "../Bucket.ts";
import { CALLS } from "./calls.ts";
import { Client, makeClient } from "./connections.ts";

/** What the app knows of the plugin, however it is drawn. */
export const s3Client = ClientPlugin.make({
  ...ABOUT,
  layer: Layer.merge(Layer.effect(Client, makeClient), Calls.add(CALLS)),
});
