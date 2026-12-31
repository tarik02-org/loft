import { createHash, X509Certificate } from "node:crypto";
import { connect } from "node:tls";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

/** So long an address may take that leads nowhere. */
const PATIENCE = Duration.seconds(3);

/** The hash of the key of a certificate, as `@loft/domain/ownTls` has it. */
const pinOf = (certificate: X509Certificate): string =>
  createHash("sha256")
    .update(certificate.publicKey.export({ type: "spki", format: "der" }))
    .digest("base64");

/** One that somebody has shown, with those behind it. */
export interface Shown {
  readonly data: string;
  readonly issuerCert?: Shown;
}

/**
 * The pin of who shows these, if that is the known one or comes after it: Loft shows with each key that the one before has
 * signed for it.
 */
export const pinAfter = (known: string, shown: Shown): string | undefined => {
  const all: Array<X509Certificate> = [];
  for (let one: Shown | undefined = shown; one !== undefined; one = one.issuerCert) {
    all.push(new X509Certificate(one.data));
  }
  const at = all.findIndex((one) => pinOf(one) === known);
  const [last] = all;
  const isAfter = all.slice(0, at).every((one, index) => {
    const before = all[index + 1];
    return before !== undefined && one.verify(before.publicKey);
  });
  return last !== undefined && at !== -1 && isAfter ? pinOf(last) : undefined;
};

/** That of whoever answers TLS at this address; none if nobody does. */
export const pinAt = (origin: string): Effect.Effect<string | undefined> =>
  Effect.callback<string | undefined>((resume) => {
    const { hostname, port } = new URL(origin);
    const socket = connect({
      host: hostname.replaceAll(/^\[|\]$/g, ""),
      port: Number(port),
      // Who it is, is what is asked here.
      rejectUnauthorized: false,
    });
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerX509Certificate();
      socket.destroy();
      resume(Effect.succeed(certificate === undefined ? undefined : pinOf(certificate)));
    });
    socket.on("error", () => {
      resume(Effect.undefined);
    });
    return Effect.sync(() => {
      socket.destroy();
    });
  }).pipe(Effect.timeoutOrElse({ duration: PATIENCE, orElse: () => Effect.undefined }));
