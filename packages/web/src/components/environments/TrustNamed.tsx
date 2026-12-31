import { useAskAgain } from "@loft/client/queries/environments";
import { useEnvironments } from "@loft/client/queries/lists";
import type { SshTarget } from "@loft/domain/Environment";
import { ViewDialog } from "@loft/ui/dialogs";

import { TrustDialog } from "#/components/environments/Trust.tsx";
import { useTrustOf } from "#/components/equipment/useTrustOf.tsx";

export interface TrustNamedProps {
  readonly name: string;
  readonly onClose: () => void;
}

/** The question about the key of a host, where only the name of its environment is known. */
export function TrustNamed({ name, onClose }: TrustNamedProps) {
  const environment = useEnvironments().find((one) => one.name === name);
  if (environment === undefined) {
    return <ViewDialog title={`${name} no longer exists`} closing="Close" onClose={onClose} />;
  }
  const { target } = environment;
  return target._tag === "Ssh" && target.follows !== undefined ? (
    <TrustFollowed name={name} follows={target.follows} onClose={onClose} />
  ) : (
    <TrustDialog environment={environment} onClose={onClose} />
  );
}

/** The same for one that is something of a plugin, which has the key. */
export function TrustFollowed({
  name,
  follows,
  onClose,
}: TrustNamedProps & { readonly follows: NonNullable<SshTarget["follows"]> }) {
  const askAgain = useAskAgain();
  const trust = useTrustOf(follows);
  return trust === undefined ? (
    <ViewDialog title={`The plugin of ${name} is off`} closing="Close" onClose={onClose} />
  ) : (
    trust(() => {
      askAgain(name);
      onClose();
    })
  );
}
