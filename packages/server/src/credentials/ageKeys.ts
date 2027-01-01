import { Rejected } from "@loft/domain/error";
import * as Age from "age-encryption";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { CredentialValue } from "./value.ts";

type AgeValue = Extract<CredentialValue, { readonly _tag: "Age" }>;

/** This key does not open it, or it is damaged. */
export class NotOpened extends Schema.TaggedError<NotOpened>()("NotOpened", { message: Schema.String }) {}

const refused = (why: string) =>
  new Rejected({ reason: { _tag: "Invalid" }, detail: `This key can't be used: ${why}` });

const valueFrom = Effect.fnUntraced(function* (identity: string) {
  const recipient = yield* Effect.tryPromise({
    try: () => Age.identityToRecipient(identity),
    catch: () => refused("it's damaged or incomplete"),
  });
  return { _tag: "Age", identity: Redacted.make(identity), recipient } satisfies AgeValue;
});

/** A person's own key with its public half, from what `age-keygen` has written. */
export const importAge = Effect.fnUntraced(function* (text: string) {
  const lines = text.split("\n").flatMap((line) => (/^\s*(?:#|$)/.test(line) ? [] : [line.trim()]));
  const [identity, ...more] = lines;
  if (identity === undefined || /^age1/i.test(identity)) {
    return yield* refused("this is a public key, and the private one is needed: `AGE-SECRET-KEY-1…`");
  }
  if (/^(?:-----BEGIN AGE|age-encryption\.org)/.test(identity)) {
    return yield* refused("it has a passphrase. `age -d <the file>` shows it without one");
  }
  if (/^AGE-PLUGIN-/i.test(identity)) {
    return yield* refused("it points to a key on a device, which Loft can't reach");
  }
  if (!/^AGE-SECRET-KEY-/i.test(identity)) {
    return yield* refused("this is no `age` key. One begins with `AGE-SECRET-KEY-1`");
  }
  if (more.length > 0) {
    return yield* refused("there are several. Add them one at a time");
  }
  return yield* valueFrom(identity.toUpperCase());
});

export const generateAge = Effect.gen(function* () {
  const identity = yield* Effect.promise(() => Age.generateX25519Identity());
  return yield* Effect.orDie(valueFrom(identity));
});

/** What was encrypted for a key, in the form with letters only. */
export const openAge = (identity: Redacted.Redacted, armored: string): Effect.Effect<Uint8Array, NotOpened> =>
  Effect.tryPromise({
    try: () => {
      const decrypter = new Age.Decrypter();
      decrypter.addIdentity(Redacted.value(identity));
      return decrypter.decrypt(Age.armor.decode(armored));
    },
    catch: () => new NotOpened({ message: "The key does not open this" }),
  });
