import type {
  Connect,
  Connection,
  NewOAuthApp,
  OAuthAppId,
  OtherService,
  Service,
  SignInEnd,
  StartSignIn,
} from "@loft/domain/Connection";
import type { Credential, CredentialRef } from "@loft/domain/Credential";
import type { CreateCredential } from "@loft/domain/Keychain";
import type { SecretUser } from "@loft/domain/Secret";
import type { Zone } from "@loft/domain/Zone";
import type { OpenSignIn, SignInKind } from "@loft/domain/wayBack";
import type { Zones } from "@loft/domain/Zones";
import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import { createContext, useContext } from "react";
import type { ComponentType, ReactNode } from "react";

import { missing } from "./missing.ts";

/**
 * What `CredentialField.tsx`, `SignIn.tsx`, `ZonesField.tsx` and `AccountZones.tsx` work with. Plugins show those, and have no way of their own
 * past them.
 */
export interface CredentialsKit {
  readonly zones: ReadonlyArray<Zone>;
  readonly credentials: ReadonlyArray<Credential>;
  readonly createCredential: (input: CreateCredential) => Effect.Effect<CredentialRef, Reason>;
  readonly removeCredential: (ref: CredentialRef) => Effect.Effect<unknown, Reason>;
  /** Has it be in these zones, and stay as it is otherwise. */
  readonly moveCredential: (ref: CredentialRef, zones: Zones) => Effect.Effect<unknown, Reason>;
  /** The public half of an SSH key, to be copied. */
  readonly PublicKey: ComponentType<{ readonly credential: CredentialRef }>;
  /** What one is, and what uses it, in a line. */
  readonly CredentialUse: ComponentType<{ readonly credential: CredentialRef }>;
  /** Draws `children` with what stops working without it. */
  readonly CredentialUsers: ComponentType<{
    readonly credential: CredentialRef;
    readonly children: (users: ReadonlyArray<SecretUser>) => ReactNode;
  }>;
  readonly connect: (input: Connect) => Effect.Effect<CredentialRef, Reason>;
  readonly createApp: (app: NewOAuthApp) => Effect.Effect<OAuthAppId, Reason>;
  /** Describes a service that no plugin knows, before an app is made there. */
  readonly saveService: (other: OtherService) => Effect.Effect<Service, Reason>;
  /**
   * Goes to the service's page, unless nobody wants that any more once it is known. It answers with the page if that is
   * beside the app. Otherwise the app is left for it, and this is over only if the person comes back to it as it was.
   */
  readonly startSignIn: (input: StartSignIn, isWanted: () => boolean) => Effect.Effect<OpenSignIn | undefined, Reason>;
  /** Goes on with the address that a page beside the app has led to. All that shows it is read anew by then. */
  readonly finishSignIn: (
    kind: SignInKind,
    address: string,
  ) => Effect.Effect<{ readonly end: SignInEnd; readonly connection: Connection | null }, Reason>;
  /** Hears of such an address where the page leads back by itself, until what it answers is called. */
  readonly onSignInBack: (heed: (address: string) => void) => () => void;
}

export const CredentialsContext = createContext<CredentialsKit | undefined>(undefined);
export const useCredentialsKit = (): CredentialsKit => useContext(CredentialsContext) ?? missing();
