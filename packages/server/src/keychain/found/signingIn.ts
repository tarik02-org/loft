import type { ApiToken } from "@loft/domain/Auth";
import { secretId } from "@loft/domain/Secret";
import type { SecretUse } from "@loft/domain/Secret";

import { ofEnd, ofUses } from "../troubles.ts";
import { ELSEWHERE } from "./Found.ts";
import type { Found } from "./Found.ts";

/** What scripts sign in to Loft with. It is kept as a hash only, by which a copy of one in the keychain is found. */
export const tokensFound = (
  tokens: ReadonlyArray<ApiToken>,
  hashes: ReadonlyMap<string, string>,
  now: number,
): ReadonlyArray<Found> =>
  tokens.map(({ id, name, createdAt, usedAt, expiresAt }) => {
    const used: ReadonlyArray<SecretUse> =
      usedAt === null ? [] : [{ by: "request", at: "", threadId: null, first: usedAt, last: usedAt, count: 1 }];
    const hash = hashes.get(id);
    return {
      hashes: hash === undefined ? [] : [hash],
      secret: {
        ...ELSEWHERE,
        id: secretId("apiToken", id),
        kind: "apiToken",
        name,
        description: "Used by scripts to reach Loft",
        place: { page: "security", row: id },
        createdAt,
        expiresAt,
        users: [],
        uses: used,
        troubles: [...ofEnd(expiresAt, now), ...ofUses(used, createdAt, false, now)],
      },
    };
  });

export const PASSWORD: Found = {
  hashes: [],
  secret: {
    ...ELSEWHERE,
    id: secretId("password", "owner"),
    kind: "password",
    name: "Your password",
    description: "What you sign in to Loft with",
    place: { page: "security", row: null },
    users: [],
    troubles: [],
  },
};
