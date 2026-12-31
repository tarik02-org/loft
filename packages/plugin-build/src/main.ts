#!/usr/bin/env node
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { buildInto } from "./buildPlugin.ts";
import { packPlugin } from "./packPlugin.ts";
import { signPlugin } from "./signPlugin.ts";

const ABOUT = {
  folder: Argument.Directory("folder", { mustExist: true }).pipe(Argument.withDefault(".")),
  as: Flag.String("as").pipe(
    Flag.withDescription("A version in the place of that in package.json, such as that of a nightly"),
    Flag.optional,
  ),
};

/** Packs what is in `dist`, and leaves the file there. */
const packed = Effect.fnUntraced(function* (from: string, as: Option.Option<string>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const own = path.dirname(path.dirname(yield* path.fromFileUrl(new URL(import.meta.url))));
  const built = path.join(from, "dist");
  const modules = path.join(own, "node_modules");
  const { manifest, file, looksFor } = yield* packPlugin({ folder: from, built }, modules, Option.getOrUndefined(as));
  const to = path.join(built, `${manifest.id}-${manifest.version}.loft`);
  yield* fs.writeFile(to, file);
  yield* Effect.forEach(looksFor, (name) =>
    Console.error(`server.mjs has an import("${name}"), which is neither in it nor in the contract of plugins`),
  );
  yield* Console.log(to);
});

const build = Command.make(
  "build",
  ABOUT,
  Effect.fnUntraced(function* ({ folder, as }) {
    const path = yield* Path.Path;
    const from = path.resolve(folder);
    yield* buildInto(from, path.join(from, "dist"));
    yield* packed(from, as);
  }),
).pipe(Command.withDescription("Build a plugin with Vite into dist, and pack it"));

const pack = Command.make(
  "pack",
  ABOUT,
  Effect.fnUntraced(function* ({ folder, as }) {
    const path = yield* Path.Path;
    yield* packed(path.resolve(folder), as);
  }),
).pipe(Command.withDescription("Make the file of a plugin, to be added in Settings, Plugins, from what is in dist"));

const sign = Command.make(
  "sign",
  {
    file: Argument.File("file", { mustExist: true }),
    key: Flag.String("key").pipe(
      Flag.withDescription("The file of a key of Ed25519, or a public key whose other half the SSH agent has"),
    ),
  },
  Effect.fnUntraced(function* ({ file, key }) {
    yield* Console.log(`Signed with ${yield* signPlugin(file, key)}`);
  }),
).pipe(Command.withDescription("Sign the file of a plugin, so that people know that its next version is from you too"));

Command.make("loft-plugin").pipe(
  Command.withDescription("Build, pack and sign plugins for Loft"),
  Command.withSubcommands([build, pack, sign]),
  Command.run({ version: "0.0.0" }),
  Effect.provide([NodeServices.layer, NodeCrypto.layer]),
  NodeRuntime.runMain,
);
