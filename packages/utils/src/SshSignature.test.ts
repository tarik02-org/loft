import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as SshSignature from "./SshSignature.ts";

const bytesOf = (text: string) => new TextEncoder().encode(text);
const TIDES = bytesOf("High at six");
const armored = (bytes: Uint8Array) =>
  `-----BEGIN SSH SIGNATURE-----\n${Buffer.from(bytes).toString("base64")}\n-----END SSH SIGNATURE-----\n`;

/** A key as people make one, and what `ssh-keygen` itself says of it. */
const madeKey = Effect.fnUntraced(function* (kind = "ed25519") {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const file = `${yield* fs.makeTempDirectoryScoped()}/key`;
  yield* spawner.string(ChildProcess.make("ssh-keygen", ["-q", "-t", kind, "-N", "", "-C", "", "-f", file]));
  const shown = yield* spawner.string(ChildProcess.make("ssh-keygen", ["-l", "-f", file]));
  return {
    file,
    publicKey: (yield* fs.readFileString(`${file}.pub`)).trim(),
    fingerprint: shown.split(" ")[1],
  };
});

layer(Layer.merge(NodeServices.layer, NodeCrypto.layer))("a signature of ssh-keygen", (it) => {
  it.effect("says whose it is, by the key and the fingerprint that ssh-keygen has for it", () =>
    Effect.gen(function* () {
      const key = yield* madeKey();
      const { signature, by } = yield* SshSignature.sign(TIDES, { key: key.file, namespace: "tides" });
      expect(by).toBe(key.publicKey);
      expect(yield* SshSignature.signer(TIDES, signature, "tides")).toBe(key.publicKey);
      expect(yield* SshSignature.fingerprint(by)).toBe(key.fingerprint);
    }),
  );

  it.effect("is of nobody for other bytes, for another purpose, or once anything in it is changed", () =>
    Effect.gen(function* () {
      const [key, other] = [yield* madeKey(), yield* madeKey()];
      const { signature } = yield* SshSignature.sign(TIDES, { key: key.file, namespace: "tides" });
      const said = Buffer.from(signature.replaceAll(/-----.*-----|\n/g, ""), "base64");
      const changedAt = (at: number) => armored(said.map((byte, index) => (index === at ? byte ^ 1 : byte)));
      const ofOther = Buffer.from(other.publicKey.split(" ")[1] ?? "", "base64").subarray(-32);
      const claimed = Buffer.from(said);
      claimed.set(ofOther, 33);

      expect(yield* SshSignature.signer(TIDES, armored(said), "tides")).toBe(key.publicKey);
      expect(yield* SshSignature.signer(bytesOf("High at seven"), signature, "tides")).toBeUndefined();
      expect(yield* SshSignature.signer(TIDES, signature, "waves")).toBeUndefined();
      expect(yield* SshSignature.signer(TIDES, armored(claimed), "tides")).toBeUndefined();
      const all = yield* Effect.forEach([...said.keys()], (at) => SshSignature.signer(TIDES, changedAt(at), "tides"));
      expect(all.filter((by) => by !== undefined)).toEqual([]);
      for (const broken of ["", "no signature", armored(new Uint8Array()), armored(Buffer.concat([said, said]))]) {
        expect(yield* SshSignature.signer(TIDES, broken, "tides")).toBeUndefined();
      }
    }),
  );

  it.effect("is not made with another kind of key, or without one, and says why", () =>
    Effect.gen(function* () {
      const { file } = yield* madeKey("ecdsa");
      const kind = yield* Effect.flip(SshSignature.sign(TIDES, { key: file, namespace: "tides" }));
      const none = yield* Effect.flip(SshSignature.sign(TIDES, { key: `${file}-gone`, namespace: "tides" }));
      expect(kind.message).toContain("Ed25519");
      expect(none.message).toContain("No such file");
    }),
  );
});
