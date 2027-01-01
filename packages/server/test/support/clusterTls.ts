import "reflect-metadata";

import { PemConverter, SubjectAlternativeNameExtension, X509CertificateGenerator } from "@peculiar/x509";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

export const tlsFiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped();
  const cert = path.join(dir, "runner.pem");
  const key = path.join(dir, "runner.key");

  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const keys = yield* Effect.promise(() => crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]));
  const certificate = yield* Effect.promise(() =>
    X509CertificateGenerator.createSelfSigned({
      name: "CN=runner",
      signingAlgorithm: algorithm,
      keys,
      extensions: [new SubjectAlternativeNameExtension([{ type: "ip", value: "127.0.0.1" }])],
    }),
  );
  const pkcs8 = yield* Effect.promise(() => crypto.subtle.exportKey("pkcs8", keys.privateKey));

  yield* fs.writeFileString(cert, certificate.toString("pem"));
  yield* fs.writeFileString(key, PemConverter.encode(pkcs8, "PRIVATE KEY"), { mode: 0o600 });

  return { LOFT_CLUSTER_CA: cert, LOFT_CLUSTER_CERT: cert, LOFT_CLUSTER_KEY: key };
});
