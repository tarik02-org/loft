import type { ChangeOAuthApp, NewOAuthApp, OAuthApp, OAuthAppId } from "@loft/domain/Connection";
import type { NotFound, Rejected } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

export interface OAuthClientSecret {
  readonly id: string;
  readonly secret: Redacted.Redacted | null;
}

/** By what a service knows an app, and what a sign-in remembers of the one that it was made by. */
export type KnownAs = Pick<OAuthApp, "service" | "address" | "clientId">;

/** Whether a sign-in with this grant was made by the app. */
export const isBy = (app: KnownAs, grant: KnownAs): boolean =>
  app.service === grant.service && app.address === grant.address && app.clientId === grant.clientId;

/** As it is written down: one without a name of its own is called after where it is. */
export interface StoredApp extends Omit<OAuthApp, "name"> {
  readonly name: string | null;
}

/** One with its secret, for the token endpoint of its service at its address, and nothing else. */
export interface OpenedApp extends KnownAs {
  readonly id: OAuthAppId;
  readonly client: OAuthClientSecret;
  readonly callback: OAuthApp["callback"];
}

/** Who Loft is at services. People register these there by hand, once each. */
export class OAuthApps extends Context.Service<
  OAuthApps,
  {
    /** The oldest first. */
    readonly list: Effect.Effect<ReadonlyArray<StoredApp>>;
    /** Nothing if it is gone, or its secret does not open with this server's key. */
    readonly get: (id: OAuthAppId) => Effect.Effect<OpenedApp | undefined>;
    readonly knownAs: (known: KnownAs) => Effect.Effect<OpenedApp | undefined>;
    /** A service knows an app once. */
    readonly create: (app: NewOAuthApp, newId?: string) => Effect.Effect<OAuthAppId, Rejected>;
    readonly change: (change: ChangeOAuthApp) => Effect.Effect<void, NotFound>;
    readonly remove: (id: OAuthAppId) => Effect.Effect<void>;
  }
>()("@loft/server/credentials/OAuthApps") {}
