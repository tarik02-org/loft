import { NEW_LOGIN, NEW_PAIR, NEW_PRIVATE_KEY } from "@loft/plugin/client/credentialEntered";
import type { CredentialRef } from "@loft/domain/Credential";
import { notForSaid, zonesWithoutKey } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { useZones } from "@loft/plugin/client/known";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";

import { SIGNS_IN } from "../Host.ts";

interface KeyFieldOptions {
  readonly label: string;
  readonly hint?: string;
  readonly before?: CredentialRef | undefined;
  /** What a new one is for, as the keychain says it, and what it is called. */
  readonly purpose: string;
  readonly name: string;
  /** Those that it has to be for. */
  readonly zones: Zones;
  /** Of several in one form, a word of each. */
  readonly among?: string;
}

/** With what one signs in at a host. */
export function useKeyField({ zones, before, hint, among, ...said }: KeyFieldOptions) {
  const known = useZones();
  return useCredentialField({
    ...said,
    ...(hint === undefined ? {} : { hint }),
    ...(among === undefined ? {} : { among }),
    before,
    none: "Ask in the terminal",
    kinds: SIGNS_IN,
    ways: [NEW_PAIR, NEW_PRIVATE_KEY, NEW_LOGIN],
    whyNot: (credential) => notForSaid(zonesWithoutKey(credential.zones, zones), known),
  });
}
