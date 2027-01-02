import "reflect-metadata";

import {
  BasicConstraintsExtension,
  PemConverter,
  SubjectAlternativeNameExtension,
  X509CertificateGenerator,
} from "@peculiar/x509";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

const ALGORITHM = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
const newKeys = Effect.promise(() => crypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"]));

/** A certificate for each of these names, by a CA of their own, as files in a folder. */
export const makeCertificates = Effect.fn("makeCertificates")(function* (folder: string, names: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const own = yield* newKeys;
  const ca = yield* Effect.promise(() =>
    X509CertificateGenerator.createSelfSigned({
      name: "CN=Stand",
      signingAlgorithm: ALGORITHM,
      keys: own,
      extensions: [new BasicConstraintsExtension(true)],
    }),
  );
  yield* fs.writeFileString(`${folder}/ca.pem`, ca.toString("pem"));

  yield* Effect.forEach(
    names,
    Effect.fnUntraced(function* (name) {
      const { privateKey, publicKey } = yield* newKeys;
      const certificate = yield* Effect.promise(() =>
        X509CertificateGenerator.create({
          subject: `CN=${name}`,
          issuer: ca.subject,
          signingAlgorithm: ALGORITHM,
          publicKey,
          signingKey: own.privateKey,
          extensions: [new SubjectAlternativeNameExtension([{ type: "dns", value: name }])],
        }),
      );
      const pkcs8 = yield* Effect.promise(() => crypto.subtle.exportKey("pkcs8", privateKey));
      yield* fs.writeFileString(`${folder}/${name}.pem`, certificate.toString("pem"));
      yield* fs.writeFileString(`${folder}/${name}.key`, PemConverter.encode(pkcs8, "PRIVATE KEY"), { mode: 0o600 });
    }),
    { discard: true },
  );

  return (name: string) => ({
    LOFT_CLUSTER_CA: `${folder}/ca.pem`,
    LOFT_CLUSTER_CERT: `${folder}/${name}.pem`,
    LOFT_CLUSTER_KEY: `${folder}/${name}.key`,
  });
});
