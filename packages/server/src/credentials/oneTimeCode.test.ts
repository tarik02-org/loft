import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import { checkCode, codeNow } from "./oneTimeCode.ts";

/** The seeds of RFC 6238, appendix B: `1234567890` again and again, in base32. */
const SHA1 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const SHA256 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
const SHA512 = `${SHA1}${SHA1}${SHA1}GEZDGNA`;
const at = (algorithm: string, secret: string) =>
  `otpauth://totp/Harbour:mira?secret=${secret}&algorithm=${algorithm}&digits=8&period=30`;

const codeAt = Effect.fnUntraced(function* (seed: string, seconds: number) {
  yield* TestClock.setTime(seconds * 1000);
  const { code, lasts } = yield* codeNow(yield* checkCode(seed));
  return [Redacted.value(code), lasts];
});

it.effect("makes the codes of RFC 6238", () =>
  Effect.gen(function* () {
    const expected = [
      [59, "94287082", "46119246", "90693936"],
      [1_111_111_109, "07081804", "68084774", "25091201"],
      [20_000_000_000, "65353130", "77737706", "47863826"],
    ] as const;
    for (const [seconds, sha1, sha256, sha512] of expected) {
      expect((yield* codeAt(at("SHA1", SHA1), seconds))[0]).toBe(sha1);
      expect((yield* codeAt(at("SHA256", SHA256), seconds))[0]).toBe(sha256);
      expect((yield* codeAt(at("SHA512", SHA512), seconds))[0]).toBe(sha512);
    }
  }),
);

it.effect("takes the key as sites show it, and says how long a code is good", () =>
  Effect.gen(function* () {
    expect(yield* codeAt("gezd gnbv gy3t qojq gezd gnbv gy3t qojq", 59)).toEqual(["287082", 1000]);
  }),
);

it.effect("takes addresses as sites write them", () =>
  Effect.gen(function* () {
    expect((yield* codeAt(at("SHA-256", SHA256), 59))[0]).toBe("46119246");
    const addresses = [
      `otpauth://totp/?secret=${SHA1}`,
      `otpauth://totp?secret=${SHA1}`,
      "otpauth://totp/x?secret=gezd%20gnbv%20gy3t%20qojq%20gezd%20gnbv%20gy3t%20qojq",
      "otpauth://totp/x?secret=GEZD-GNBV-GY3T-QOJQ-GEZD-GNBV-GY3T-QOJQ",
    ];
    const codes = yield* Effect.forEach(addresses, (address) => codeAt(address, 59));
    expect(codes).toEqual(addresses.map(() => ["287082", 1000]));
  }),
);

it.effect("refuses what no codes can be made of", () =>
  Effect.gen(function* () {
    const wrong = [
      "",
      "287082",
      "not a key!",
      "GEZDGNBVGY3T",
      "otpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ&counter=1",
      "otpauth://totp/x",
      "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&digits=4",
      "otpauth://totp/x?secret=GEZDGNBVGY3TQOJQ&period=1",
    ];
    const why = yield* Effect.forEach(wrong, (text) => Effect.flip(checkCode(text)));
    expect(why.map(({ reason }) => reason._tag)).toEqual(wrong.map(() => "Invalid"));
  }),
);
