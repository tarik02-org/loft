import "reflect-metadata";
import { connect } from "node:tls";
import { BasicConstraintsExtension, PemConverter, X509Certificate, X509CertificateGenerator } from "@peculiar/x509";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Certificates } from "../secrets/Certificates.ts";

/** Every curl and every Windows knows it, which cannot be said of the newer ones. */
const ALGORITHM = { name: "ECDSA", namedCurve: "P-256", hash: "SHA-256" };
/** What RFC 5280 has for a certificate that does not run out: whoever goes by the key does not ask how old this is. */
const NEVER = DateTime.toDateUtc(DateTime.makeUnsafe("9999-12-31T23:59:59Z"));
/** A clock that is behind is nothing to refuse it for. */
const ALWAYS = DateTime.toDateUtc(DateTime.makeUnsafe(0));
/** So long an address may take that leads nowhere. */
const PATIENCE = Duration.seconds(3);

const keyOf = (certificate: string) => new Uint8Array(new X509Certificate(certificate).publicKey.rawData);

/** All keys of Loft have the same name: which one it is, only the key itself says. */
const NAME = "CN=Loft";
const LASTING = { notBefore: ALWAYS, notAfter: NEVER, signingAlgorithm: ALGORITHM };

const newKeys = Effect.promise(() => crypto.subtle.generateKey(ALGORITHM, true, ["sign", "verify"]));
const keptOf = (keys: Effect.Success<typeof newKeys>, certificate: X509Certificate) =>
  Effect.map(
    Effect.promise(() => crypto.subtle.exportKey("pkcs8", keys.privateKey)),
    (key) => ({
      certificate: certificate.toString("pem"),
      key: Redacted.make(PemConverter.encode(key, "PRIVATE KEY")),
    }),
  );

export const layer = Layer.succeed(
  Certificates,
  Certificates.of({
    make: Effect.gen(function* () {
      const keys = yield* newKeys;
      const certificate = yield* Effect.promise(() =>
        X509CertificateGenerator.createSelfSigned({ name: NAME, keys, ...LASTING }),
      );
      return yield* keptOf(keys, certificate);
    }),
    makeAfter: Effect.fnUntraced(function* (before) {
      const keys = yield* newKeys;
      const former = PemConverter.decodeFirst(Redacted.value(before));
      const signingKey = yield* Effect.promise(() =>
        crypto.subtle.importKey("pkcs8", former, ALGORITHM, false, ["sign"]),
      );
      const signedBy = (extensions: Array<BasicConstraintsExtension>) =>
        Effect.promise(() =>
          X509CertificateGenerator.create({
            subject: NAME,
            issuer: NAME,
            publicKey: keys.publicKey,
            signingKey,
            extensions,
            ...LASTING,
          }),
        );
      const kept = yield* keptOf(keys, yield* signedBy([]));
      // One that may sign for others is not taken from who answers with it, so there are two.
      const signer = yield* signedBy([new BasicConstraintsExtension(true, undefined, true)]);
      return { ...kept, signer: signer.toString("pem") };
    }),
    keyOf,
    keyAt: ({ hostname, port }) =>
      Effect.callback<Uint8Array | undefined>((resume) => {
        const socket = connect({
          host: hostname.replaceAll(/^\[|\]$/g, ""),
          port: Number(port),
          // Who it is, is what is asked here.
          rejectUnauthorized: false,
        });
        socket.once("secureConnect", () => {
          const certificate = socket.getPeerX509Certificate()?.toString();
          socket.destroy();
          resume(Effect.succeed(certificate === undefined ? undefined : keyOf(certificate)));
        });
        socket.on("error", () => {
          resume(Effect.undefined);
        });
        return Effect.sync(() => {
          socket.destroy();
        });
      }).pipe(Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.undefined })),
  }),
);
