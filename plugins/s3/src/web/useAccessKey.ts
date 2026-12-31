import type { CredentialRef } from "@loft/domain/Credential";
import { notForSaid, zonesWithoutKey } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { useZones } from "@loft/plugin/client/known";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";

interface AccessKeyOptions {
  readonly before: CredentialRef | undefined;
  /** What a new one is for: a connection, a bucket or a storage. */
  readonly name: string;
  readonly purpose: string;
  readonly hint?: string;
  /** What it means that there is none, where one is not needed. */
  readonly none?: string;
  /** Those that it has to be for, where agents use what it opens. */
  readonly zones?: Zones;
}

/** An access key of S3, which the keychain has as a login. */
export function useAccessKey({ before, name, purpose, hint, none, zones }: AccessKeyOptions) {
  const known = useZones();
  return useCredentialField({
    label: "Access key",
    ...(hint === undefined ? {} : { hint }),
    ...(none === undefined ? {} : { none }),
    before,
    kinds: ["login"],
    ways: [
      {
        id: "key",
        title: "New access key",
        kind: "login",
        words: { username: "Access key ID", password: "Secret access key" },
      },
    ],
    name: `${name}-access-key`,
    purpose,
    ...(zones === undefined
      ? {}
      : { whyNot: (credential) => notForSaid(zonesWithoutKey(credential.zones, zones), known) }),
  });
}
