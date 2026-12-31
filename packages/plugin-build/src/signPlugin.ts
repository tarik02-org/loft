import { NAMESPACES, signedPlugin, withSignature } from "@loft/domain/Signed";
import * as SshSignature from "@loft/utils/SshSignature";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Signs the file of a plugin, in the place of a signature that it has. The key is a file, or a public key whose other half
 * the SSH agent has, as in a command that Loft gives a key to. Answers with the fingerprint of the key.
 */
export const signPlugin = Effect.fn("signPlugin")(function* (file: string, key: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { unsigned } = signedPlugin(yield* fs.readFile(file));
  let from = key;
  if (key.startsWith("ssh-")) {
    from = path.join(yield* fs.makeTempDirectoryScoped({ prefix: "loft-key-" }), "key.pub");
    yield* fs.writeFileString(from, `${key}\n`);
  }
  const { signature, by } = yield* SshSignature.sign(unsigned, { key: from, namespace: NAMESPACES.plugin });
  yield* fs.writeFile(file, withSignature(unsigned, signature));
  return yield* SshSignature.fingerprint(by);
}, Effect.scoped);
