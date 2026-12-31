import { PluginId } from "@loft/domain/Plugin";
import { FILES, PluginManifest } from "@loft/domain/PluginBuild";
import { NAMESPACES, withSignature } from "@loft/domain/Signed";
import { CONTRACT_VERSION } from "@loft/plugin/contract";
import * as SshSignature from "@loft/utils/SshSignature";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export const TIDES = PluginId.make("tides");
const encode = Schema.encodeSync(Schema.fromJsonString(PluginManifest));
/** The same for all, or a file that is made twice would be another one. */
const MADE = DateTime.toDate(DateTime.makeUnsafe("2000-01-01T00:00:00Z"));

/** A file with these in it, by their names. */
export const zipped = (files: Readonly<Record<string, string | Uint8Array>>) =>
  Stream.fromIterable(
    Object.entries(files).map(([name, content]) =>
      Zip.file(name, typeof content === "string" ? new TextEncoder().encode(content) : content, { mtime: MADE }),
    ),
  ).pipe(Stream.pipeThroughChannel(Zip.encode()), Stream.mkUint8Array);

/** Code of a plugin that adds nothing, with this as its layer. */
export const codeOf = (layer = "Layer.empty", description = "") => `
  import * as Effect from "effect/Effect";
  import * as Layer from "effect/Layer";
  import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
  export default ServerPlugin.make({ id: "tides", name: "Tides", description: "${description}", layer: ${layer} });
`;

/** The file of a plugin as it is built apart, by hand. */
export const pluginFile = ({
  code = codeOf(),
  more = {},
  ...said
}: Partial<PluginManifest> & {
  readonly code?: string;
  /** Other files in it. */
  readonly more?: Readonly<Record<string, string>>;
} = {}) => {
  const manifest = {
    id: TIDES,
    name: "Tides",
    description: "",
    version: "1.0.0",
    contract: CONTRACT_VERSION,
    needs: [],
  };
  return zipped({
    [FILES.manifest]: encode({ ...manifest, ...said }),
    [FILES.server]: code,
    ...more,
  });
};

/** Somebody who makes plugins, with a key of their own. */
export const makePublisher = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const key = `${yield* fs.makeTempDirectoryScoped()}/key`;
  yield* spawner.string(ChildProcess.make("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", key]));
  const publicKey = (yield* fs.readFileString(`${key}.pub`)).trim();
  return {
    publicKey,
    fingerprint: yield* SshSignature.fingerprint(publicKey),
    sign: (file: Uint8Array) =>
      Effect.map(SshSignature.sign(file, { key, namespace: NAMESPACES.plugin }), ({ signature }) =>
        withSignature(file, signature),
      ),
  };
});
