import type { CredentialRef } from "@loft/domain/Credential";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { NoToken } from "./Credentials.ts";
import { OAuthApps } from "./OAuthApps.ts";
import { askForTokens } from "./tokenEndpoint.ts";
import type { OAuthValue, ServiceGrant } from "./value.ts";

/** A token is renewed this long before its end, as what it is given to takes time too. */
const EARLY = Duration.toMillis(Duration.minutes(2));

export const lasts = ({ expiresAt }: OAuthValue, now: number): boolean => expiresAt === null || expiresAt > now;
export const lastsLong = (value: OAuthValue, now: number): boolean => lasts(value, now + EARLY);

/** Why a person has to sign in again; nothing if they need not. */
export const problemOf = (value: OAuthValue, now: number): string | undefined => {
  const { renewal, refreshToken } = value;
  if (renewal._tag !== "Service") {
    return undefined;
  }
  return (
    renewal.over ??
    (refreshToken === null && !lasts(value, now)
      ? `The sign-in ran out, and ${hostOf(renewal.grant)} gives no longer one. Sign in again.`
      : undefined)
  );
};

const hostOf = ({ address }: ServiceGrant): string => new URL(address).host;

/** Another token for one that ends. A refusal for good is part of the answer, so that it is kept and asked for once. */
export const renewed = Effect.fn("serviceTokens.renewed")(function* (
  ref: CredentialRef,
  grant: ServiceGrant,
  current: OAuthValue,
) {
  const { refreshToken } = current;
  if (refreshToken === null) {
    return current;
  }
  const host = hostOf(grant);
  const later = (detail: string) => new NoToken({ ref, reason: "NotRenewed", detail });
  const app = yield* (yield* OAuthApps).knownAs(grant);
  if (app === undefined) {
    return yield* later(
      `The OAuth app at ${host} used for this sign-in no longer exists, or its secret can't be opened. Add it again with the same client ID, or sign in again.`,
    );
  }
  return yield* askForTokens({
    ...grant,
    client: app.client,
    grant: { grant_type: "refresh_token", refresh_token: Redacted.value(refreshToken) },
  }).pipe(
    Effect.map((tokens): OAuthValue => ({
      ...current,
      ...tokens,
      refreshToken: tokens.refreshToken ?? (grant.rotates ? null : refreshToken),
    })),
    Effect.catchTags({
      ServiceAway: ({ message }) => Effect.fail(later(`Couldn't renew the token: ${message}.`)),
      TokenRefused: ({ reason, code }) => {
        switch (reason) {
          case "Grant":
            return Effect.succeed<OAuthValue>({
              ...current,
              refreshToken: null,
              renewal: {
                _tag: "Service",
                grant,
                over: `${host} no longer renews this sign-in, because it was revoked or unused for too long. Sign in again.`,
              },
            });
          case "Client":
            return Effect.fail(
              later(`${host} no longer accepts the secret of this OAuth app. Enter the new one in the keychain.`),
            );
          case "Other":
            return Effect.fail(later(`Couldn't renew the token: ${host} refused (${code}).`));
        }
      },
    }),
  );
});
