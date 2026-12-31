import { provenByPasskey } from "@loft/client/auth/auth";
import { useAuthStatus } from "@loft/client/auth/entering";
import type { Proof } from "@loft/domain/Auth";
import { SHOWN_HERE, useSteadyMutation } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { ModalForm } from "@loft/ui/dialogs";
import { Field } from "@loft/ui/fields";
import { Failed } from "@loft/ui/notes";

import { hasPasskeys } from "#/connection/passkeys.ts";

interface ProofFormProps {
  readonly title: string;
  readonly description?: string;
  readonly action: string;
  /** What is done once they have. A server that refuses the proof says so here. */
  readonly onProof: (proof: Proof) => Promise<unknown>;
  readonly onSaved: () => void;
  readonly onCancel: () => void;
}

/** Has the person show that it is them, for what a browser that is signed in may not do by that alone. */
export function ProofForm({ title, description, action, onProof, onSaved, onCancel }: ProofFormProps) {
  const withPasskey = useSteadyMutation<unknown, void, unknown>({
    mutationFn: () => provenByPasskey().then(onProof),
    onSuccess: onSaved,
  });
  const { data: status } = useAuthStatus();
  return (
    <ModalForm
      title={title}
      {...(description === undefined ? {} : { description })}
      action={action}
      onCancel={onCancel}
      onSaved={onSaved}
      onSubmit={(form) => {
        const password = form.get("loft-password");
        return onProof({ _tag: "Password", password: typeof password === "string" ? password : "" });
      }}
    >
      <Field
        label="Your Loft password"
        name="loft-password"
        type="password"
        autoComplete="current-password"
        required
        autoFocus
      />
      {status?.passkeys === true && hasPasskeys && (
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={withPasskey.isPending}
            onClick={() => {
              withPasskey.mutate(undefined, { failed: SHOWN_HERE });
            }}
          >
            Use a passkey
          </Button>
        </div>
      )}
      <Failed error={withPasskey.error} />
    </ModalForm>
  );
}
