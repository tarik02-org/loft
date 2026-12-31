import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { Addresses } from "@loft/plugin/server/Addresses";
import { bySha256, makeDownload } from "@loft/plugin/server/Download";
import { Folder } from "@loft/plugin/server/Folder";
import { SetupFailed } from "@loft/plugin/server/Setup";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Zip from "effect/encoding/Zip";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { RELEASES, RELEASES_OPTION } from "../releases.ts";
import type { VaultProblem } from "../Vault.ts";
import { problem } from "./problem.ts";

/** Bitwarden's program for terminals, as it is built from its open source. */
export const VERSION = "2026.11.2";
interface Build {
  /** What the release calls the system. */
  readonly name: string;
  readonly sha256: string;
}
const BUILDS: Readonly<Record<string, Build>> = {
  "linux-x64": { name: "linux", sha256: "c03ed7f6612a39e9850b53db9154358e301679a162b06f31acd428be3fa6bd88" },
  "linux-arm64": { name: "linux-arm64", sha256: "77edb199cba34305152e1d145704d44d64e175870c67872a054ab4e041e48ebb" },
  "darwin-x64": { name: "macos", sha256: "2297778036ae89b4f4c2e6e227a501c15a9683523e65f7299c6c60013e06a081" },
  "darwin-arm64": { name: "macos-arm64", sha256: "477495a420fe11d8b04dae4738410488d32e4722d7b65eb5040a98e8dcd5f8e0" },
};
const FILE = "bw";

/** Where Bitwarden's program is on this server. It is got once, for whoever needs it first, and checked. */
export class Program extends Context.Service<Program, { readonly path: Effect.Effect<string, VaultProblem> }>()(
  "@loft/plugin-bitwarden/server/Program",
) {}

export const makeProgram = Effect.fn("makeProgram")(function* ({
  platform = `${process.platform}-${process.arch}`,
  builds = BUILDS,
}: { readonly platform?: string; readonly builds?: typeof BUILDS } = {}) {
  const named = yield* Effect.orDie(Config.option(Config.String("LOFT_BITWARDEN_CLI")));
  if (Option.isSome(named)) {
    return Program.of({ path: Effect.succeed(named.value) });
  }
  const build = builds[platform];
  if (build === undefined) {
    return Program.of({
      path: Effect.fail(problem(`Bitwarden has no program for ${platform}. Name one with LOFT_BITWARDEN_CLI.`)),
    });
  }
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const addresses = yield* Addresses;
  const own = yield* (yield* Folder).path;
  const [folder, version] = [path.join(own, "program"), `${VERSION}-${platform}`];

  // An older Loft had it beside the vaults. It was checked as it came.
  const former = path.join(own, `bw-${VERSION}`);
  yield* Effect.gen(function* () {
    if (yield* fs.exists(former)) {
      yield* fs.makeDirectory(path.join(folder, version), { recursive: true });
      yield* fs.rename(former, path.join(folder, version, FILE));
    }
  }).pipe(Effect.ignore({ log: "Warn", message: "Bitwarden's program was not taken over, and is got anew" }));

  const { there, ready } = yield* makeDownload({
    folder,
    version,
    file: FILE,
    what: "the program of Bitwarden",
    address: Effect.map(addresses.get(RELEASES_OPTION), (from = RELEASES) => {
      const url = `${from.replace(/\/+$/, "")}/cli-v${VERSION}/bw-oss-${build.name}-${VERSION}.zip`;
      return { url, name: url };
    }),
    integrity: bySha256(build.sha256),
    // It is all that is in there.
    unpack: (archive, into) =>
      fs.stream(archive).pipe(
        Stream.pipeThroughChannel(Zip.decode()),
        Stream.flatMap(({ body }) => body),
        Stream.run(fs.sink(path.join(into, FILE), { mode: 0o755 })),
        Effect.catchTag("ZipError", ({ message }) =>
          Effect.fail(new SetupFailed({ detail: `Couldn't unpack the download: ${message}` })),
        ),
      ),
  });
  // What is there already is not to be tidied away while this server runs.
  yield* there;
  return Program.of({ path: Effect.mapError(ready, ({ detail }) => problem(detail)) });
});

export const ProgramLive = Layer.effect(Program, makeProgram()).pipe(
  Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);
