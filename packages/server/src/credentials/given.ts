import { CredentialRef } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { CredentialValue } from "./value.ts";

const Secret = Schema.RedactedFromValue(Schema.String);

/** What a command is given of credentials. */
export const Given = Schema.Struct({
  env: Schema.Record(Schema.String, Secret),
  /** What its output must not show. */
  hidden: Schema.Array(Secret),
  /** Private keys that a version before this let it sign anything with, for a command that runs since then. */
  keys: Schema.Array(Secret),
  /** Private keys that it may ask to sign with: each time somebody decides. They stay on the server. */
  signers: Schema.Array(Schema.Struct({ ref: CredentialRef, key: Secret })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  /** `age` keys that `sops` may ask to open files with: each time somebody decides. They stay on the server too. */
  openers: Schema.Array(Schema.Struct({ ref: CredentialRef, identity: Secret, recipient: Schema.String })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([])),
  ),
  /** Keys of GPG that it may ask to sign and open with: each time somebody decides. The private halves stay here. */
  gpg: Schema.Array(
    Schema.Struct({ ref: CredentialRef, privateKey: Secret, publicKey: Schema.String, fingerprint: Schema.String }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** What Git is told in its environment; and what signs its commits, if something does. */
  commits: Schema.optionalKey(
    Schema.Struct({
      config: Schema.Record(Schema.String, Schema.String),
      signer: Schema.NullOr(
        Schema.Struct({
          ref: CredentialRef,
          key: Secret,
          publicKey: Schema.String,
          /** Of a key of GPG. Without it, this is one of SSH. */
          fingerprint: Schema.optionalKey(Schema.String),
          /** Whether somebody decides about each. Others were allowed as the key was chosen. */
          isAsked: Schema.Boolean,
        }),
      ),
      /** Where the environment has the socket for that and what goes with it, once it does. */
      folder: Schema.NullOr(Schema.String),
    }),
  ),
  /** The socket in its environment where it finds them, once there is one. */
  socket: Schema.NullOr(Schema.String),
  /** The one where `sops` finds the others, once there is one. */
  sopsSocket: Schema.NullOr(Schema.String).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
  /** The home of `gpg` that was made for it, once there is one. */
  gpgHome: Schema.NullOr(Schema.Struct({ home: Schema.String, version: Schema.String })).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
  ),
});
export type Given = typeof Given.Type;

export type GivenCommits = NonNullable<Given["commits"]>;

export const NOTHING_GIVEN: Given = {
  env: {},
  hidden: [],
  keys: [],
  signers: [],
  openers: [],
  gpg: [],
  socket: null,
  sopsSocket: null,
  gpgHome: null,
};

type Lent = Pick<Given, "env"> & Partial<Pick<Given, "hidden" | "signers" | "openers" | "gpg">>;
const variablesOf = (name: string, ref: CredentialRef, value: CredentialValue): Lent => {
  switch (value._tag) {
    case "Secret":
      return { env: { [name]: value.value }, hidden: [value.value] };
    case "OAuth":
      return { env: { [name]: value.accessToken }, hidden: [value.accessToken] };
    case "Login":
      return {
        env: { [name]: value.password, [`${name}_USERNAME`]: Redacted.make(value.username) },
        hidden: [value.password],
      };
    // The public key is what tells OpenSSH and git which key of the agent is meant.
    case "Ssh":
      return { env: { [name]: Redacted.make(value.publicKey) }, signers: [{ ref, key: value.privateKey }] };
    case "Gpg": {
      const { privateKey, publicKey, fingerprint } = value;
      return { env: { [name]: Redacted.make(fingerprint) }, gpg: [{ ref, privateKey, publicKey, fingerprint }] };
    }
    // With the public key a command makes new files.
    case "Age":
      return {
        env: { [name]: Redacted.make(value.recipient) },
        openers: [{ ref, identity: value.identity, recipient: value.recipient }],
      };
  }
};

interface GivenValue {
  /** Of the variable. */
  readonly name: string;
  readonly ref: CredentialRef;
  readonly value: CredentialValue;
  /** Of a login that has them: the one that is good as the command begins. */
  readonly code?: Redacted.Redacted | undefined;
}

export const givenOf = (values: ReadonlyArray<GivenValue>): Given => {
  const all = values.map(({ name, ref, value, code }) => {
    const lent = variablesOf(name, ref, value);
    return code === undefined
      ? lent
      : { ...lent, env: { ...lent.env, [`${name}_CODE`]: code }, hidden: [...(lent.hidden ?? []), code] };
  });
  return {
    env: Object.fromEntries(all.flatMap(({ env }) => Object.entries(env))),
    hidden: all.flatMap(({ hidden = [] }) => hidden),
    keys: [],
    signers: all.flatMap(({ signers = [] }) => signers),
    openers: all.flatMap(({ openers = [] }) => openers),
    gpg: all.flatMap(({ gpg = [] }) => gpg),
    socket: null,
    sopsSocket: null,
    gpgHome: null,
  };
};

export const hiddenIn = ({ hidden }: Given): ReadonlyArray<string> => hidden.map(Redacted.value);
