import type { CredentialRef } from "@loft/domain/Credential";
import type { SecretUser } from "@loft/domain/Secret";
import type { ReactNode } from "react";

import { useCredentials } from "@loft/client/queries/lists";
import { useSecrets } from "@loft/client/queries/credentials";
import { credentialSaid } from "@loft/client/settings/secrets";

interface CredentialUsersProps {
  readonly credential: CredentialRef;
  readonly children: (users: ReadonlyArray<SecretUser>) => ReactNode;
}

/** For who says more of what uses one than a line does. */
export function CredentialUsers({ credential: ref, children }: CredentialUsersProps) {
  const secret = useSecrets().data?.secrets.find((one) => one.ref === ref);
  return children(secret?.users.filter(({ needsIt }) => needsIt) ?? []);
}

/** What a credential is, what uses it and whether it works, for a line of a list. */
export function CredentialUse({ credential: ref }: { readonly credential: CredentialRef }) {
  const kind = useCredentials().find((one) => one.ref === ref)?.kind;
  const secret = useSecrets().data?.secrets.find((one) => one.ref === ref);
  return credentialSaid(kind, secret);
}
