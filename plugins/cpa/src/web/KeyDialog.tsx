import type { Provider } from "@loft/domain/Provider";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { FormDialog, ViewDialog } from "@loft/ui/dialogs";
import { Spinner } from "@loft/ui/spinner";

import type { ManagementKey } from "../CpaRpcs.ts";
import { useKeys, useRemoveKey, useSaveKey } from "./keys.ts";

interface KeyDialogProps {
  readonly provider: Provider;
  readonly onClose: () => void;
}

/** Asks for the key for the management of a provider, or takes it off. */
export function KeyDialog({ provider, onClose }: KeyDialogProps) {
  const { data: keys, error } = useKeys();
  return keys === undefined ? (
    <ViewDialog title="Management key" closing="Close" error={error} onClose={onClose}>
      {error === null && <Spinner tone="muted" aria-label="Loading" />}
    </ViewDialog>
  ) : (
    <KeyForm provider={provider} before={keys.find((one) => one.provider === provider.name)} onClose={onClose} />
  );
}

function KeyForm({
  provider: { name },
  before,
  onClose,
}: KeyDialogProps & { readonly before: ManagementKey | undefined }) {
  const save = useSaveKey();
  const remove = useRemoveKey();
  const key = useCredentialField({
    label: "Key",
    ...(before === undefined ? {} : { none: "None" }),
    before: before?.credential,
    kinds: ["secret"],
    ways: [{ id: "key", title: "New key", kind: "secret", words: { value: "Management key" } }],
    name: `${name}-management`,
    purpose: `Reads the limits of the accounts behind ${name}`,
  });
  return (
    <FormDialog
      title="Management key"
      description={`If ${name} is a CLIProxyAPI, Loft can show the limits of each account behind it on the page Usage. Loft only reads them.`}
      action="Save"
      onClose={onClose}
      onSubmit={(form) =>
        key.save(
          form,
          (credential) => save.run({ provider: name, credential }),
          () => remove.run(name),
        )
      }
    >
      {key.field}
    </FormDialog>
  );
}
