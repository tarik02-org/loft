import type { Connections } from "@loft/domain/Connection";
import type { CredentialRef } from "@loft/domain/Credential";
import { oauthAppSecretId } from "@loft/domain/Secret";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import type { SignedIn } from "../../credentials/Connections.ts";
import { isBy } from "../../credentials/OAuthApps.ts";
import type { KnownAs } from "../../credentials/OAuthApps.ts";
import { brokenIf, ELSEWHERE, hashesOf, usesOf } from "./Found.ts";
import type { Found, Uses } from "./Found.ts";

interface Known extends Pick<Connections, "services" | "apps"> {
  readonly connections: ReadonlyArray<SignedIn>;
  readonly opened: ReadonlyMap<string, Option.Option<Redacted.Redacted>>;
  readonly used: Uses;
  /** By which app a sign-in was made; nothing for a token or a password, which are taken without one. */
  readonly madeBy: ReadonlyMap<CredentialRef, KnownAs>;
}

/** Who Loft is at services, with the accounts that were signed in by each. */
export const clientsFound = ({ services, apps, connections, opened, used, madeBy }: Known) =>
  Effect.forEach(
    apps,
    Effect.fnUntraced(function* (app) {
      const { service, address, clientId, hasSecret } = app;
      const id = oauthAppSecretId(app.id);
      const secret = Option.flatten(Option.fromNullishOr(opened.get(id)));
      const found: Found = {
        hashes: yield* hashesOf(Option.toArray(secret)),
        secret: {
          ...ELSEWHERE,
          id,
          kind: "oauthClient",
          name: app.name,
          description: `${services.find((one) => one.id === service)?.name ?? service} at ${new URL(address).host}: ${clientId}`,
          place: null,
          users: connections
            .filter(({ ref }) => {
              const by = madeBy.get(ref);
              return by !== undefined && isBy(app, by);
            })
            .map(({ ref, login }) => ({
              kind: "Sign-in",
              name: login ?? ref,
              place: { page: "keychain", row: ref },
              needsIt: true,
              holdsIt: false,
              problem: null,
            })),
          uses: usesOf(used, id),
          troubles: brokenIf(hasSecret && Option.isNone(secret)),
        },
      };
      return found;
    }),
  );
