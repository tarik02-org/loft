import { serve } from "@loft/mcp/testing/servers";
import type { PushAddress } from "@loft/domain/Notification";
import { Pushed } from "@loft/domain/Notification";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Base64Url from "effect/encoding/Base64Url";

const { subtle } = globalThis.crypto;
const CURVE = { name: "ECDH", namedCurve: "P-256" };
const utf8 = (text: string) => new TextEncoder().encode(text);
const bytesOf = (text: string) => new Uint8Array(Result.getOrThrow(Base64Url.decode(text)));
const decodePushed = Schema.decodeUnknownSync(Schema.fromJsonString(Pushed));
const decodeClaims = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ aud: Schema.String, exp: Schema.Finite, sub: Schema.String })),
);

const derived = Effect.fnUntraced(function* (
  secret: Uint8Array<ArrayBuffer>,
  salt: Uint8Array<ArrayBuffer>,
  info: Uint8Array,
  length: number,
) {
  const key = yield* Effect.promise(() => subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]));
  const how = { name: "HKDF", hash: "SHA-256", salt, info: new Uint8Array(info) };
  return new Uint8Array(yield* Effect.promise(() => subtle.deriveBits(how, key, length * 8)));
});

const proven = Effect.fnUntraced(function* (authorization: string) {
  const {
    head = "",
    claims = "",
    signature = "",
    key = "",
  } = /^vapid t=(?<head>[^.]+)\.(?<claims>[^.]+)\.(?<signature>[^,]+), k=(?<key>.+)$/.exec(authorization)?.groups ?? {};
  const how = { name: "ECDSA", namedCurve: "P-256" };
  const signer = yield* Effect.promise(() => subtle.importKey("raw", bytesOf(key), how, false, ["verify"]));
  const said = utf8(`${head}.${claims}`);
  const isSigned = yield* Effect.promise(() =>
    subtle.verify({ name: "ECDSA", hash: "SHA-256" }, signer, bytesOf(signature), said),
  );
  if (!isSigned) {
    throw new Error("It is not signed with this key");
  }
  return { proof: decodeClaims(new TextDecoder().decode(bytesOf(claims))), key };
});

export interface Received {
  /** Which browser it is for. */
  readonly to: string;
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly message: Pushed;
  /** By whom, as is proven. */
  readonly proof: ReturnType<typeof decodeClaims>;
  readonly key: string;
}

/**
 * The push service of a browser's maker, and the browsers behind it. It has the standards by WebCrypto alone, and nothing
 * of the code that it is to check. A message that does not open, or whose proof is not good, is refused with a 400.
 */
export const startPushService = Effect.gen(function* () {
  const { publicKey, privateKey } = yield* Effect.promise(() => subtle.generateKey(CURVE, true, ["deriveBits"]));
  const point = new Uint8Array(yield* Effect.promise(() => subtle.exportKey("raw", publicKey)));
  const auth = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const received: Array<Received> = [];
  /** What each browser's address answers, for tests to change; 201 if nothing is said. */
  const answers = new Map<string, number>();

  const open = Effect.fnUntraced(function* (body: Uint8Array<ArrayBuffer>) {
    const [salt, length = 0] = [body.slice(0, 16), body[20]];
    const [sender, sealed] = [body.slice(21, 21 + length), body.slice(21 + length)];
    const from = yield* Effect.promise(() => subtle.importKey("raw", sender, CURVE, false, []));
    const shared = new Uint8Array(
      yield* Effect.promise(() => subtle.deriveBits({ name: "ECDH", public: from }, privateKey, 256)),
    );
    const info = new Uint8Array([...utf8("WebPush: info\0"), ...point, ...sender]);
    const secret = yield* derived(shared, auth, info, 32);
    const raw = yield* derived(secret, salt, utf8("Content-Encoding: aes128gcm\0"), 16);
    const iv = yield* derived(secret, salt, utf8("Content-Encoding: nonce\0"), 12);
    const key = yield* Effect.promise(() => subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]));
    const plain = new Uint8Array(yield* Effect.promise(() => subtle.decrypt({ name: "AES-GCM", iv }, key, sealed)));
    return new TextDecoder().decode(plain.slice(0, plain.lastIndexOf(2)));
  });
  const origin = yield* serve(() =>
    Effect.fnUntraced(function* (request: Request) {
      const to = new URL(request.url).pathname.slice(1);
      const status = answers.get(to) ?? 201;
      const headers = Object.fromEntries(request.headers);
      const message = decodePushed(yield* open(new Uint8Array(yield* Effect.promise(() => request.arrayBuffer()))));
      received.push({ to, status, headers, message, ...(yield* proven(headers["authorization"] ?? "")) });
      return new Response(null, { status });
    }),
  );
  return {
    origin,
    /** Every try, also what was not taken. */
    received,
    answers,
    /** What a browser gives a page. */
    addressOf: (name: string): PushAddress => ({
      endpoint: `${origin}/${name}`,
      p256dh: Base64Url.encode(point),
      auth: Base64Url.encode(auth),
    }),
  };
});
