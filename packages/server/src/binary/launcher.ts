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
import { makeService } from "./service.ts";
import { unpacked } from "./unpacked.ts";

// What the binary runs. Threads, WebAssembly and the daemons are opened as files, so the bundle in it is unpacked, and
// started from there as it is everywhere else. docs/internals/releasing.md has more.

const about = Schema.decodeSync(About)(NodeBinary.textOf("about.json"));

/** Runs a file of the bundle in this process. */
const start = Effect.fn("start")(function* (file: string, data: string) {
  const path = yield* Path.Path;
  const folder = yield* unpacked({
    id: about.id,
    archive: NodeBinary.bytesOf("bundle.zip"),
    programs: path.join(data, "program"),
    pid: process.pid,
  });
  process.env["LOFT_VERSION"] ??= about.version;
  process.env["LOFT_WEB_DIR"] ??= path.join(folder, "web");
  process.env["LOFT_LINK_DIR"] ??= path.join(folder, "link");
  process.env["LOFT_PLUGINS_DIR"] ??= path.join(folder, "plugins");
  NodeBinary.runHere(path.join(folder, "server", file));
});
/** With the data folder that the variables name. */
const startThere = (file: string) =>
  Effect.flatMap(DataDirectory, ({ path }) => start(file, path)).pipe(Effect.provide(DataDirectoryLive));

/** What somebody has set for another Loft, or for all programs, is not meant for the one on their own computer. */
const NOT_MEANT = [
  "LOFT_DATABASE_URL",
  "LOFT_LINK_DIR",
  "LOFT_LOCAL_ENVIRONMENT",
  "LOFT_ORIGIN",
  "LOFT_PLUGINS_DIR",
  "LOFT_VERSION",
  "LOFT_WEB_DIR",
];
const service = makeService(about, ({ data, env, home, programs }) =>
  Effect.suspend(() => {
    for (const name of NOT_MEANT) {
      delete process.env[name];
    }
    Object.assign(process.env, env);
    if (programs.length > 0) {
      // Only Windows has some.
      process.env["PATH"] = [...programs, process.env["PATH"] ?? ""].join(";");
    }
    process.chdir(home);
    return start("launcher.mjs", data);
  }).pipe(Effect.provide(NodeServices.layer)),
);

const resetPassword = Command.make("reset-password", {}, () => startThere("resetPassword.mjs")).pipe(
  Command.withDescription("Print a link that sets a new password"),
);

const loft = Command.make("loft", {}, () => startThere("launcher.mjs")).pipe(
  Command.withDescription("Start the server"),
  Command.withSubcommands([resetPassword, service]),
  Command.run({ version: about.version }),
  Effect.provide(NodeServices.layer),
);

if (NodeBinary.startedFor === undefined) {
  NodeRuntime.runMain(loft);
} else {
  NodeBinary.runHere(NodeBinary.startedFor);
}
