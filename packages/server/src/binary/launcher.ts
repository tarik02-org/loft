/* oxlint-disable effecttsgo/process-env-in-effect -- it makes the environment of the server, which it then loads */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";

import { DataDirectory } from "../site/DataDirectory.ts";
import { DataDirectoryLive } from "../site/DataDirectoryLive.ts";
import { About } from "./About.ts";
import * as NodeBinary from "./NodeBinary.ts";
import { unpacked } from "./unpacked.ts";

// What the binary runs. Threads, WebAssembly and the daemons are opened as files, so the bundle in it is unpacked, and
// started from there as it is everywhere else. docs/internals/releasing.md has more.

const about = Schema.decodeSync(About)(NodeBinary.textOf("about.json"));

/** Runs a file of the bundle in this process. */
const start = Effect.fn("start")(function* (file: string) {
  const path = yield* Path.Path;
  const folder = yield* unpacked({
    id: about.id,
    archive: NodeBinary.bytesOf("bundle.zip"),
    programs: path.join((yield* DataDirectory).path, "program"),
    pid: process.pid,
  });
  process.env["LOFT_VERSION"] ??= about.version;
  process.env["LOFT_WEB_DIR"] ??= path.join(folder, "web");
  process.env["LOFT_LINK_DIR"] ??= path.join(folder, "link");
  process.env["LOFT_PLUGINS_DIR"] ??= path.join(folder, "plugins");
  NodeBinary.runHere(path.join(folder, "server", file));
}, Effect.provide(DataDirectoryLive));

const resetPassword = Command.make("reset-password", {}, () => start("resetPassword.mjs")).pipe(
  Command.withDescription("Print a link that sets a new password"),
);

const loft = Command.make("loft", {}, () => start("launcher.mjs")).pipe(
  Command.withDescription("Start the server"),
  Command.withSubcommands([resetPassword]),
  Command.run({ version: about.version }),
  Effect.provide(NodeServices.layer),
);

if (NodeBinary.startedFor === undefined) {
  NodeRuntime.runMain(loft);
} else {
  NodeBinary.runHere(NodeBinary.startedFor);
}
