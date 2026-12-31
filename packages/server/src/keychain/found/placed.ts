import { isKey } from "@loft/domain/Credential";
import { SecretId } from "@loft/domain/Secret";
import type { SecretUser } from "@loft/domain/Secret";

import type { PlacedCredential } from "../../credentials/CredentialPlaces.ts";
import type { CredentialUserHere } from "../users.ts";
import { usesOf } from "./Found.ts";
import type { Found, Uses } from "./Found.ts";

/** What places of plugins keep. Whether it is needed, or there twice, is for that place to say. */
export const placedFound = (
  placed: ReadonlyArray<PlacedCredential>,
  used: Uses,
  usersOf: (credential: PlacedCredential) => ReadonlyArray<CredentialUserHere>,
): ReadonlyArray<Found> =>
  placed.map((one) => {
    const {
      ref,
      kind,
      description,
      zones,
      sites = [],
      hasCode = false,
      passkeyAt,
      username = null,
      folders,
      place: { title, plugin },
    } = one;
    return {
      hashes: [],
      secret: {
        id: SecretId.make(ref),
        kind,
        name: ref,
        description,
        ref,
        keptIn: title,
        ...(folders.length === 0 ? {} : { folders }),
        place: { page: plugin, row: null },
        zones,
        createdAt: null,
        expiresAt: null,
        isRenewed: false,
        // Logins may be thousands, and nothing can be set up with one.
        users: isKey(kind) ? usersOf(one).map(({ way: _way, zones: _zoneIds, ...user }): SecretUser => user) : [],
        uses: usesOf(used, ref),
        ...(kind === "login"
          ? { login: { username, sites, hasCode, ...(passkeyAt === undefined ? {} : { passkeyAt }) } }
          : {}),
        troubles: [],
      },
    };
  });
