import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";

const utf8 = (text: string) => new TextEncoder().encode(text);
const bytes = (...parts: ReadonlyArray<ArrayLike<number>>) =>
  Uint8Array.from(parts.flatMap((part) => Array.from(part)));
const sha256 = (data: Uint8Array<ArrayBuffer>) =>
  Effect.map(
    Effect.promise(() => crypto.subtle.digest("SHA-256", data)),
    (hash) => new Uint8Array(hash),
  );

/** The few forms of CBOR that WebAuthn needs here. */
const cbor = {
  bytes: (value: Uint8Array) => bytes([0x59, value.length >> 8, value.length & 0xff], value),
  text: (value: string) => bytes([0x60 + value.length], utf8(value)),
  map: (...entries: ReadonlyArray<ArrayLike<number>>) => bytes([0xa0 + entries.length / 2], ...entries),
};

/** WebAuthn wants a signature's two numbers in DER, and the browser's crypto gives them one after another. */
const der = (raw: Uint8Array) => {
  const integer = (part: Uint8Array) => {
    const start = part.findIndex((byte) => byte !== 0);
    const short = part.subarray(start);
    const value = (short[0] ?? 0) > 0x7f ? bytes([0], short) : short;
    return bytes([0x02, value.length], value);
  };
  const body = bytes(integer(raw.subarray(0, 32)), integer(raw.subarray(32)));
  return bytes([0x30, body.length], body);
};

const clientData = (type: string, challenge: string, origin: string) =>
  utf8(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

const PRESENT_AND_VERIFIED = 0x05;
const WITH_KEY = 0x40;

/**
 * An authenticator with one passkey, as WebAuthn describes it. The page it is asked from is told in `origin`. Those that
 * share passkeys between devices do not count how often one was used.
 */
export const makeAuthenticator = Effect.fnUntraced(function* ({ counts }: { readonly counts: boolean }) {
  const { privateKey, publicKey } = yield* Effect.promise(() =>
    crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]),
  );
  const point = new Uint8Array(yield* Effect.promise(() => crypto.subtle.exportKey("raw", publicKey)));
  const id = crypto.getRandomValues(new Uint8Array(16));
  let counter = 0;

  const data = Effect.fnUntraced(function* (origin: string, flags: number) {
    counter += counts ? 1 : 0;
    return bytes(yield* sha256(utf8(new URL(origin).hostname)), [flags, 0, 0, 0, counter]);
  });
  const answer = {
    id: Base64Url.encode(id),
    rawId: Base64Url.encode(id),
    type: "public-key",
    clientExtensionResults: {},
  } as const;

  return {
    create: Effect.fnUntraced(function* (challenge: string, origin: string) {
      // EC2, ES256, P-256, and the point.
      const key = bytes(
        [0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20],
        point.subarray(1, 33),
        [0x22, 0x58, 0x20],
        point.subarray(33),
      );
      const authData = bytes(
        yield* data(origin, PRESENT_AND_VERIFIED + WITH_KEY),
        new Uint8Array(16),
        [0, id.length],
        id,
        key,
      );
      const attestation = cbor.map(
        cbor.text("fmt"),
        cbor.text("none"),
        cbor.text("attStmt"),
        cbor.map(),
        cbor.text("authData"),
        cbor.bytes(authData),
      );
      return {
        ...answer,
        response: {
          clientDataJSON: Base64Url.encode(clientData("webauthn.create", challenge, origin)),
          attestationObject: Base64Url.encode(attestation),
        },
      };
    }),
    get: Effect.fnUntraced(function* (challenge: string, origin: string) {
      const authData = yield* data(origin, PRESENT_AND_VERIFIED);
      const client = clientData("webauthn.get", challenge, origin);
      const signed = bytes(authData, yield* sha256(client));
      const signature = yield* Effect.promise(() =>
        crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, signed),
      );
      return {
        ...answer,
        response: {
          clientDataJSON: Base64Url.encode(client),
          authenticatorData: Base64Url.encode(authData),
          signature: Base64Url.encode(der(new Uint8Array(signature))),
        },
      };
    }),
  };
});
export type Authenticator = Effect.Success<ReturnType<typeof makeAuthenticator>>;
