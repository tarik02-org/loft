import type { CredentialRef } from "@loft/domain/Credential";
import { isBroken } from "@loft/domain/Secret";
import type { Secret, SecretId, SecretUse, Trouble } from "@loft/domain/Secret";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { hashSecret } from "../../secrets/token.ts";
import { ofSameValue } from "../troubles.ts";

// What each kind of secret says of itself, from what `SecretListLive` has asked for all of them.

/** A secret with what is compared of it. Neither the values nor their hashes are told to anybody. */
export interface Found {
  readonly secret: Secret;
  readonly hashes: ReadonlyArray<string>;
}

/** By the ID of a secret. */
export type Uses = ReadonlyMap<string, ReadonlyArray<SecretUse>>;

/** Uses of one that are told. */
export const SHOWN = 8;
export const usesOf = (used: Uses, id: CredentialRef | SecretId): ReadonlyArray<SecretUse> =>
  (used.get(id) ?? []).slice(0, SHOWN);

/** Shorter ones may well be the same by accident, such as a header that says `true`. */
const COMPARED = 8;
export const hashesOf = (values: ReadonlyArray<Redacted.Redacted>) =>
  Effect.forEach(
    values.map(Redacted.value).filter(({ length }) => length >= COMPARED),
    hashSecret,
  );

/** What all that is no credential has in common. */
export const ELSEWHERE = {
  description: "",
  ref: null,
  zones: null,
  createdAt: null,
  expiresAt: null,
  isRenewed: false,
  uses: null,
} as const;

const NOT_OPEN: Trouble = { kind: "unreadable", text: "This server's key can't decrypt it. Enter it again." };
export const brokenIf = (isClosed: boolean): ReadonlyArray<Trouble> => (isClosed ? [NOT_OPEN] : []);

const sorted = (troubles: ReadonlyArray<Trouble>): ReadonlyArray<Trouble> => [
  ...troubles.filter(isBroken),
  ...troubles.filter((trouble) => !isBroken(trouble)),
];

/** All of them, each with the names of those that have the same value. */
export const compared = (found: ReadonlyArray<Found>): ReadonlyArray<Secret> => {
  const byHash = Map.groupBy(
    found.flatMap(({ secret, hashes }) => [...new Set(hashes)].map((hash) => ({ hash, secret }))),
    ({ hash }) => hash,
  );
  return found.map(({ secret, hashes }) => {
    const same = hashes
      .flatMap((hash) => byHash.get(hash) ?? [])
      .flatMap((one) => (one.secret.id === secret.id ? [] : [one.secret.name]));
    return Object.assign({}, secret, {
      troubles: sorted([...secret.troubles, ...ofSameValue([...new Set(same)])]),
    });
  });
};
