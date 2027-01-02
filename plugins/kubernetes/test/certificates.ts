import "reflect-metadata";

import { PemConverter, SubjectAlternativeNameExtension, X509CertificateGenerator } from "@peculiar/x509";
import * as Effect from "effect/Effect";

/** A certificate for a name or an address that vouches for itself, and its key, as clusters have them. */
export const certificateFor = Effect.fnUntraced(function* (type: "dns" | "ip", value: string) {
  const algorithm = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
  const keys = yield* Effect.promise(() => crypto.subtle.generateKey(algorithm, true, ["sign", "verify"]));
  const certificate = yield* Effect.promise(() =>
    X509CertificateGenerator.createSelfSigned({
      name: "CN=cluster",
      signingAlgorithm: algorithm,
      keys,
      extensions: [new SubjectAlternativeNameExtension([{ type, value }])],
    }),
  );
  const pkcs8 = yield* Effect.promise(() => crypto.subtle.exportKey("pkcs8", keys.privateKey));
  return { cert: certificate.toString("pem"), key: PemConverter.encode(pkcs8, "PRIVATE KEY") };
});
