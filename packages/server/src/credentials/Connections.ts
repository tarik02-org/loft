import type * as Domain from "@loft/domain/Connection";
import type { CredentialRef } from "@loft/domain/Credential";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { SignInService } from "@loft/plugin/server/SignInService";
import type { ThreadId } from "@loft/domain/Thread";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import type { SignInFailed } from "./connectionPlacement.ts";

/** Where a browser that comes back from a service goes on. */
export interface SignInResult {
  readonly end: Domain.SignInEnd;
  /** The page of the settings it came from. */
  readonly settings: SettingsPageId;
  /** The thread it came from instead, whose agent had asked. */
  readonly threadId?: ThreadId | undefined;
  readonly ref: CredentialRef | null;
  /** The MCP server that it was for. */
  readonly mcpServer?: Domain.StartSignIn["mcpServer"];
}

/** An account that an agent has signed in to, before anything keeps it. */
export interface Arrived {
  /** What it would be called. */
  readonly ref: CredentialRef;
  /** The name of the service. */
  readonly service: string;
  readonly address: string;
  /** Whom the service says that it is; none if it does not say. */
  readonly login: string | null;
  readonly scopes: ReadonlyArray<string>;
  readonly zones: Zones;
}

/** A sign-in as it is written down, without a look at its token. */
export type SignedIn = Omit<Domain.Connection, "problem" | "app" | "lacks" | "scopes">;

/** Signing in to services, which plugins describe. What a sign-in gives is kept in `Credentials`. */
export class Connections extends Context.Service<
  Connections,
  {
    /** Lets people sign in to a service, for as long as the scope is open. */
    readonly describe: (service: SignInService) => Effect.Effect<void, never, Scope.Scope>;
    readonly all: Effect.Effect<Domain.Connections>;
    /** The same for who opens the tokens by itself. */
    readonly known: Effect.Effect<
      Pick<Domain.Connections, "services" | "apps"> & { readonly connections: ReadonlyArray<SignedIn> }
    >;
    /** What a credential is from, if it is from a sign-in. */
    readonly get: (ref: CredentialRef) => Effect.Effect<Domain.Connection | undefined>;
    /** Whose token endpoint this is: that of a service, or of a place of it where Loft has an app or an account. */
    readonly placeOf: (tokenUrl: string) => Effect.Effect<Pick<Domain.OAuthApp, "service" | "address"> | undefined>;
    readonly createApp: (
      app: Domain.NewOAuthApp,
      newId?: string,
    ) => Effect.Effect<Domain.OAuthAppId, NotFound | Rejected>;
    /** The one that the same request has made before. */
    readonly appMadeAs: (newId: string) => Effect.Effect<Domain.OAuthAppId | undefined>;
    /** Describes a service that no plugin knows. It is there once it has an app. */
    readonly saveService: (other: Domain.OtherService) => Effect.Effect<Domain.Service, Rejected>;
    readonly changeApp: (change: Domain.ChangeOAuthApp) => Effect.Effect<void, NotFound | Rejected>;
    readonly removeApp: (id: Domain.OAuthAppId) => Effect.Effect<void>;
    /** Signs in with a token, or a name and a password, if the service takes them. */
    readonly connect: (input: Domain.Connect, newId?: string) => Effect.Effect<CredentialRef, NotFound | Rejected>;
    /** Answers with the page to open. Only the browser it is for can finish it, once and within an hour. */
    readonly start: (
      input: Domain.StartSignIn,
      options: {
        /** Under which address the browser has Loft open. */
        readonly origin: string;
        /**
         * The secret the browser has from another sign-in; without it, it gets one. Or the thread whose agent signs in,
         * and which alone can finish it then, with `finishFor`.
         */
        readonly browser: string | undefined | { readonly threadId: ThreadId };
      },
    ) => Effect.Effect<Domain.StartedSignIn & { readonly browser: string }, NotFound | Rejected>;
    /** Takes what the browser brings back. */
    readonly finish: (callback: URLSearchParams, browser: string | undefined) => Effect.Effect<SignInResult>;
    /** The same for the agent of a thread. The account is kept once `agreed` has let it, and in the zones it is in too. */
    readonly finishFor: <E, R>(
      threadId: ThreadId,
      callback: URLSearchParams,
      agreed: (arrived: Arrived) => Effect.Effect<void, E, R>,
    ) => Effect.Effect<Pick<Arrived, "ref" | "login" | "service">, E | NotFound | Rejected | SignInFailed, R>;
  }
>()("@loft/server/credentials/Connections") {}
