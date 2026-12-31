import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as OpenPgp from "openpgp";
import { expect, it } from "@effect/vitest";

import { importGpg, isGitObject, partsOf } from "./gpgKeys.ts";

const PASSPHRASE = "open sesame";
const make = (options: { readonly curve: "curve25519Legacy" | "nistP256"; readonly passphrase?: string }) =>
  Effect.promise(() =>
    OpenPgp.generateKey({ type: "ecc", userIDs: [{ name: "Mira", email: "mira@harbour.example" }], ...options }),
  );
const why = (text: string, passphrase: string | null = null) =>
  Effect.map(Effect.flip(importGpg(text, passphrase)), ({ message }) => message);

it.live("opens a key with its passphrase once, and says why it cannot take another", () =>
  Effect.gen(function* () {
    const locked = yield* make({ curve: "curve25519Legacy", passphrase: PASSPHRASE });
    const value = yield* importGpg(locked.privateKey, PASSPHRASE);
    expect((yield* partsOf(value)).map(({ _tag }) => _tag)).toEqual(["Ed25519", "X25519"]);
    expect(value.publicKey).toContain("BEGIN PGP PUBLIC KEY BLOCK");
    expect(value.publicKey).not.toContain("PRIVATE");
    // Kept without it, as nobody is there to enter it when it is used.
    const again = yield* importGpg(Redacted.value(value.privateKey), null);
    expect(again.fingerprint).toBe(value.fingerprint);

    expect(yield* why(locked.privateKey)).toContain("passphrase, which is needed");
    expect(yield* why(locked.privateKey, "another")).toContain("the passphrase is another one");
    expect(yield* why(locked.publicKey)).toContain("public key");
    expect(yield* why("AGE-SECRET-KEY-1")).toContain("damaged");
    const other = yield* make({ curve: "nistP256" });
    expect(yield* why(other.privateKey)).toContain("nistP256. Loft works with RSA and Curve25519");
  }),
);

it("knows a commit and a tag from all else that somebody could want signed", () => {
  const hash = "0123456789abcdef0123456789abcdef01234567";
  const who = "Mira Lind <mira@harbour.example> 1798286400 +0200";
  expect(isGitObject(`tree ${hash}\nparent ${hash}\nauthor ${who}\ncommitter ${who}\n\nfirst\n`)).toBe(true);
  expect(isGitObject(`object ${hash}\ntype commit\ntag v1\ntagger ${who}\n\none\n`)).toBe(true);
  expect(isGitObject(`I owe you all.\ntree ${hash}\nauthor ${who}\ncommitter ${who}\n`)).toBe(false);
  expect(isGitObject(`tree ${hash}\nI owe you all.\n`)).toBe(false);
  expect(isGitObject("")).toBe(false);
});
