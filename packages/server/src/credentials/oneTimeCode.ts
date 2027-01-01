import { Rejected } from "@loft/domain/error";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { TOTP } from "otpauth";

// Codes that change with the time (TOTP, RFC 6238), as authenticator apps show them.

const ALGORITHMS = new Set(["SHA1", "SHA256", "SHA512"]);
/** Shorter ones than this no site gives: it was not copied whole. */
const SHORTEST_KEY = 10;

const isFit = (totp: TOTP | undefined): totp is TOTP =>
  totp !== undefined &&
  totp.secret.bytes.length >= SHORTEST_KEY &&
  ALGORITHMS.has(totp.algorithm) &&
  [6, 7, 8].includes(totp.digits) &&
  Number.isInteger(totp.period) &&
  totp.period >= 10 &&
  totp.period <= 300;

/** A key as sites show it: many do so in groups. */
const keyIn = (text: string) => text.replaceAll(/[\s-]/g, "");

/**
 * What a site gives for an app: its text, or the address in its picture. `URI.parse` of the library is not for these
 * addresses: it refuses some that sites do give, with no label, with `SHA-256`, or with the key in groups.
 */
const read = (text: string): TOTP | undefined => {
  const url = /^otpauth:/i.test(text) ? URL.parse(text) : null;
  if (url === null) {
    return new TOTP({ secret: keyIn(text) });
  }
  const said = (name: string, otherwise: string) => url.searchParams.get(name) ?? otherwise;
  return url.host.toLowerCase() === "totp"
    ? new TOTP({
        secret: keyIn(said("secret", "")),
        algorithm: said("algorithm", "SHA1"),
        digits: Number(said("digits", "6")),
        period: Number(said("period", "30")),
      })
    : undefined;
};

const totpOf = (text: string): Effect.Effect<TOTP, Rejected> =>
  Effect.try(() => read(text)).pipe(
    Effect.filterOrFail(isFit),
    Effect.catchTag(
      ["UnknownError", "NoSuchElementError"],
      () =>
        new Rejected({
          reason: { _tag: "Invalid" },
          detail:
            "Loft can't create codes from this. Enter the key the site shows for authenticator apps, or `otpauth://totp/…`",
        }),
    ),
  );

/** Refuses what no codes can be made of. */
export const checkCode = (text: string): Effect.Effect<Redacted.Redacted, Rejected> =>
  Effect.as(totpOf(text.trim()), Redacted.make(text.trim()));

export interface OneTimeCode {
  readonly code: Redacted.Redacted;
  /** For so many milliseconds it is good from now. */
  readonly lasts: number;
}

/** The code of now. */
export const codeNow = Effect.fnUntraced(function* (kept: Redacted.Redacted) {
  // It was looked at before it was kept.
  const totp = yield* Effect.orDie(totpOf(Redacted.value(kept)));
  const timestamp = yield* Clock.currentTimeMillis;
  return {
    code: Redacted.make(totp.generate({ timestamp })),
    lasts: totp.remaining({ timestamp }),
  } satisfies OneTimeCode;
});
