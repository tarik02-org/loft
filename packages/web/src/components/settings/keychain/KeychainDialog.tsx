import * as Effect from "effect/Effect";
import { plainRef } from "@loft/domain/Credential";
import type { CredentialRef, KeyKind } from "@loft/domain/Credential";
import type { Connection, OAuthApp, Service } from "@loft/domain/Connection";
import type { ProjectId } from "@loft/domain/Project";
import { oauthAppSecretId } from "@loft/domain/Secret";
import type { Secret } from "@loft/domain/Secret";
import { connectionTitle, SignInDialog } from "@loft/plugin/kit/SignIn";

import { useCredentials } from "@loft/client/queries/lists";
import { NO_CONNECTIONS, useConnections, useRemoveApp } from "@loft/client/queries/connections";
import { useRemoveCredential } from "@loft/client/queries/credentials";
import { CredentialDialog, PublicKeyDialog } from "#/components/settings/CredentialDialog.tsx";
import type { StoredSecret } from "#/components/settings/CredentialDialog.tsx";
import { KeepDialog } from "#/components/settings/keychain/KeepDialog.tsx";
import { TakeOutDialog } from "#/components/settings/keychain/TakeOutDialog.tsx";
import { DeleteSecretDialog } from "#/components/settings/keychain/DeleteSecretDialog.tsx";
import { AppDialog, NewAppDialog } from "#/components/settings/keychain/AppDialogs.tsx";

/** The page of the settings that sign-ins come back to. */
const PAGE = "keychain";

/** What a person wants to do with the keychain. */
export type Asking =
  | { readonly _tag: "New"; readonly projectId?: ProjectId }
  | { readonly _tag: "Connect" | "NewApp" }
  | { readonly _tag: "Delete"; readonly secret: Secret }
  | { readonly _tag: "Change"; readonly secret: StoredSecret }
  | { readonly _tag: "Keep"; readonly credential: CredentialRef }
  | {
      readonly _tag: "TakeOut";
      readonly wish: "Show" | "Copy";
      readonly credential: CredentialRef;
      /** `password`, or `value`. */
      readonly called: string;
    }
  | { readonly _tag: "PublicKey"; readonly credential: CredentialRef; readonly kind: KeyKind }
  | { readonly _tag: "SignIn"; readonly connection: Connection; readonly service: Service }
  | { readonly _tag: "App"; readonly app: OAuthApp };

/** What a secret is called for people: a sign-in by whom it is of. */
export const secretTitle = ({ ref, name }: Secret, connections: ReadonlyArray<Connection>): string => {
  const connection = connections.find((one) => one.ref === ref);
  return connection === undefined ? plainRef(name) : connectionTitle(connection);
};

export const appOf = ({ id }: Secret, apps: ReadonlyArray<OAuthApp>) =>
  apps.find((app) => id === oauthAppSecretId(app.id));

interface KeychainDialogProps {
  readonly asking: Asking;
  readonly onClose: () => void;
}

export function KeychainDialog({ asking, onClose }: KeychainDialogProps) {
  const credentials = useCredentials();
  const { services, connections, apps } = useConnections().data ?? NO_CONNECTIONS;
  switch (asking._tag) {
    case "New":
      return (
        <CredentialDialog
          {...(asking.projectId === undefined ? {} : { first: { kind: "secret", projectId: asking.projectId } })}
          onClose={onClose}
        />
      );
    case "Connect":
      return <SignInDialog services={services} takesOther settings={PAGE} onClose={onClose} />;
    case "SignIn":
      return <SignInDialog services={[asking.service]} again={asking.connection} settings={PAGE} onClose={onClose} />;
    case "NewApp":
      return <NewAppDialog onClose={onClose} />;
    case "App":
      return (
        <AppDialog app={asking.app} service={services.find(({ id }) => id === asking.app.service)} onClose={onClose} />
      );
    case "Change": {
      const credential = credentials.find(({ ref }) => ref === asking.secret.ref);
      return credential === undefined ? null : (
        <CredentialDialog
          credential={credential}
          secret={asking.secret}
          isConnection={connections.some(({ ref }) => ref === credential.ref)}
          onClose={onClose}
        />
      );
    }
    case "TakeOut": {
      const { credential: ref, called, wish } = asking;
      return (
        <TakeOutDialog
          hidden={{ ref, what: "value" }}
          called={`${called} of ${plainRef(ref)}`}
          wish={wish}
          onClose={onClose}
        />
      );
    }
    case "Keep": {
      const credential = credentials.find(({ ref }) => ref === asking.credential);
      return credential === undefined ? null : <KeepDialog credential={credential} onClose={onClose} />;
    }
    case "PublicKey":
      return <PublicKeyDialog credential={asking.credential} kind={asking.kind} onClose={onClose} />;
    case "Delete":
      return (
        <DeleteDialog
          secret={asking.secret}
          title={secretTitle(asking.secret, connections)}
          isConnection={connections.some(({ ref }) => ref === asking.secret.ref)}
          app={appOf(asking.secret, apps)}
          onClose={onClose}
        />
      );
  }
}

interface DeleteDialogProps {
  readonly secret: Secret;
  readonly title: string;
  readonly isConnection: boolean;
  readonly app: OAuthApp | undefined;
  readonly onClose: () => void;
}

function DeleteDialog({ secret: { ref, users }, title, isConnection, app, onClose }: DeleteDialogProps) {
  const remove = useRemoveCredential();
  const removeApp = useRemoveApp();
  const note =
    app !== undefined
      ? users.length === 0
        ? "No account is signed in with it."
        : "Anyone who signed in with it stays signed in until their token expires. After that, they need another OAuth app."
      : `${users.some(({ needsIt }) => needsIt) ? "" : "Nothing uses it. "}${
          isConnection
            ? "Loft is signed out. The service still lists Loft until you revoke its access there."
            : "This can't be undone."
        }`;
  return (
    <DeleteSecretDialog
      title={title}
      users={users}
      note={note}
      {...(app === undefined ? {} : { missing: "These sign-ins can no longer be renewed:" })}
      onConfirm={() => (app !== undefined ? removeApp.run(app.id) : ref === null ? Effect.void : remove.run(ref))}
      onClose={onClose}
    />
  );
}
