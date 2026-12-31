import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Command from "effect/cli/Command";
import * as Cli from "./Cli.ts";

Cli.command.pipe(
  Command.run({ version: "0.0.0" }),
  // Not `fetch`, which speaks HTTP/2 with GitHub: all files go over one connection there, and once GitHub has enough of
  // that (`ENHANCE_YOUR_CALM`), it takes none of them, however often one tries.
  Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NodeHttpClient.layerNodeHttp)),
  NodeRuntime.runMain,
);
