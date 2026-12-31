import type { Credential, CredentialRef } from "@loft/domain/Credential";
import type { CredentialGrant } from "@loft/domain/CredentialGrant";
import { isBroken, SecretId } from "@loft/domain/Secret";
import type { SecretUser, Trouble } from "@loft/domain/Secret";
import type { ThreadId } from "@loft/domain/Thread";
import type { Zone, ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import type { KeptCredential } from "../../credentials/Credentials.ts";
import { secretOf } from "../../credentials/value.ts";
import type { CredentialValue } from "../../credentials/value.ts";
import { isRenewed, ofRefusals, ofUses, ofValue, ofZones } from "../troubles.ts";
import type { CredentialUserHere } from "../users.ts";
import { hashesOf, usesOf } from "./Found.ts";
import type { Found, Uses } from "./Found.ts";

/** A credential with its value, or why that cannot be had. */
export interface Opened extends KeptCredential {
  readonly value: Result.Result<CredentialValue, { readonly message: string }>;
}

/** What is the same in two credentials that open the same. */
const comparedOf = (value: CredentialValue): Redacted.Redacted =>
  value._tag === "Age"
    ? Redacted.make(value.recipient)
    : value._tag === "Gpg"
      ? Redacted.make(value.fingerprint)
      : value._tag === "Ssh"
        ? // Without the comment, which has the credential's name.
          Redacted.make(value.publicKey.split(" ").slice(0, 2).join(" "))
        : secretOf(value);

interface Known {
  readonly used: Uses;
  readonly grants: ReadonlyArray<CredentialGrant>;
  readonly usersOf: (credential: Pick<Credential, "ref" | "zones" | "projectId">) => ReadonlyArray<CredentialUserHere>;
  readonly zones: ReadonlyArray<Zone>;
  /** Of the threads that something was used for. */
  readonly zonesOfThreads: ReadonlyMap<ThreadId, ZoneId>;
  readonly now: number;
}

const troublesOf = (
  { value, notRenewed, threadId, projectId, zones, createdAt }: Opened,
  ref: CredentialRef,
  { used, zones: known, zonesOfThreads, now }: Known,
  using: ReadonlyArray<CredentialUserHere>,
  isGiven: boolean,
): ReadonlyArray<Trouble> => {
  const all = used.get(ref) ?? [];
  const usedIn = new Set(all.flatMap((use) => (use.threadId === null ? [] : (zonesOfThreads.get(use.threadId) ?? []))));
  const ofItself = Result.match(value, {
    onFailure: ({ message }): ReadonlyArray<Trouble> => [{ kind: "unreadable", text: message }],
    onSuccess: (opened) => ofValue(opened, now),
  });
  const isAtEnd = ofItself.some(isBroken);
  return [
    ...ofItself,
    ...(notRenewed === null || isAtEnd ? [] : [{ kind: "notRenewed" as const, text: notRenewed }]),
    // It is known already why it is not accepted.
    ...(isAtEnd ? [] : ofRefusals(using)),
    ...(threadId === null && projectId === undefined ? ofZones(zones, using, usedIn, known) : []),
    ...ofUses(all, createdAt, isGiven || using.some(({ way }) => way !== "policy"), now),
  ];
};

export const credentialsFound = (credentials: ReadonlyArray<Opened>, known: Known) =>
  Effect.forEach(
    credentials,
    Effect.fnUntraced(function* (credential) {
      const { ref, kind, description, zones, createdAt, threadId, projectId } = credential;
      const value = Result.getOrUndefined(credential.value);
      const grants = known.grants.filter((grant) => grant.ref === ref).map((grant) => grant.threadId);
      // One that an agent has kept for a conversation is not given to it: it is asked about there.
      const givenTo = threadId === null || grants.includes(threadId) ? grants : [threadId, ...grants];
      const using = known.usersOf(credential);
      const found: Found = {
        hashes:
          value === undefined || Redacted.value(comparedOf(value)) === "" ? [] : yield* hashesOf([comparedOf(value)]),
        secret: {
          id: SecretId.make(ref),
          kind,
          name: ref,
          description,
          ref,
          place: null,
          zones: threadId === null && projectId === undefined ? zones : null,
          ...(givenTo.length === 0 ? {} : { givenTo }),
          ...(threadId === null ? {} : { isOfThread: true as const }),
          ...(projectId === undefined ? {} : { projectId }),
          createdAt,
          expiresAt: value?._tag === "OAuth" ? value.expiresAt : null,
          isRenewed: value !== undefined && isRenewed(value),
          users: using.map(({ way: _way, zones: _zoneIds, ...user }): SecretUser => user),
          uses: usesOf(known.used, ref),
          ...(kind === "login"
            ? {
                login: {
                  username: value?._tag === "Login" ? value.username : null,
                  sites: credential.sites ?? [],
                  hasCode: credential.hasCode === true,
                  ...(credential.passkeyAt === undefined ? {} : { passkeyAt: credential.passkeyAt }),
                  ...(value?._tag === "Login" && Redacted.value(value.password) === "" ? { hasNoPassword: true } : {}),
                  ...(credential.previousUntil === undefined ? {} : { previousUntil: credential.previousUntil }),
                },
              }
            : {}),
          troubles: troublesOf(credential, ref, known, using, givenTo.length > 0),
        },
      };
      return found;
    }),
  );
