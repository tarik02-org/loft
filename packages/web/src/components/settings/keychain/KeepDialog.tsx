import { plainNameOf } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import type { CredentialHome } from "@loft/domain/CredentialMove";
import type { Thread } from "@loft/domain/Thread";
import { onlyIn } from "@loft/domain/Zones";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { Failed, Note } from "@loft/ui/notes";

import { useProjectMeant } from "@loft/client/finding/projectMeant";
import { useBringThreads } from "@loft/client/queries/broughtThreads";
import { useProjects, useThreads } from "@loft/client/queries/lists";
import { useCredentialMove, useMoveCredential, useSecrets } from "@loft/client/queries/credentials";
import { UserList } from "#/components/settings/keychain/SecretDetails.tsx";
import { useHomeField } from "#/components/settings/keychain/useHomeField.tsx";

interface KeepDialogProps {
  readonly credential: Credential;
  readonly onClose: () => void;
}

/** Has a credential be for others than now. One that was only for a conversation is kept for good so. */
export function KeepDialog({ credential, onClose }: KeepDialogProps) {
  const threads = useThreads();
  const { data, isLoading } = useSecrets();
  const ids =
    credential.isOfThread === true ? (data?.secrets.find(({ ref }) => ref === credential.ref)?.givenTo ?? []) : [];
  const isBringing = useBringThreads(ids);
  // Whom it is for at first is found by its thread.
  return isLoading || isBringing ? null : (
    <Keeping credential={credential} thread={threads.find(({ id }) => ids.includes(id))} onClose={onClose} />
  );
}

function Keeping({
  credential: { ref, description, isOfThread, projectId, zones },
  thread,
  onClose,
}: KeepDialogProps & { readonly thread: Thread | undefined }) {
  const projects = useProjects();
  const move = useMoveCredential();
  const { meant } = useProjectMeant(thread?.projectId ?? projectId);
  const zoneId = meant?.zoneId ?? projects.find(({ id }) => id === projectId)?.zoneId;
  const inZone = zoneId === undefined ? undefined : onlyIn(zoneId);
  // Who moves one wants the other of both.
  const first: CredentialHome | undefined =
    isOfThread === true || projectId !== undefined
      ? inZone && { _tag: "Zones", zones: inZone }
      : meant && { _tag: "Project", projectId: meant.id };
  const home = useHomeField({ first, zones: projectId === undefined && isOfThread !== true ? zones : inZone });
  const change = useCredentialMove({ ref, to: home.home });
  const isKept = isOfThread !== true;
  return (
    <FormDialog
      title={`${isKept ? "Move" : "Keep"} ${plainNameOf(ref)}`}
      description={
        isKept ? "Its value and what is known of it stay." : "It stays in the keychain after its thread is deleted."
      }
      action={isKept ? "Move" : "Keep"}
      onClose={onClose}
      onSubmit={(form) =>
        move.mutateAsync({ ref, to: home.home, ...(isKept ? {} : { description: text(form, "description") }) })
      }
    >
      {!isKept && (
        <Field
          label="What it is for"
          hint="Agents read this too."
          name="description"
          placeholder="Reads issues of the site's repository"
          defaultValue={description}
        />
      )}
      {home.field}
      <div className="grid gap-2 text-sm" aria-live="polite">
        <Failed error={change.error ?? (change.data?.problem ? { message: change.data.problem } : null)} />
        {change.data !== undefined && change.data.loses.length > 0 && (
          <Note tone="warning">
            <p>These use or mention it, and won&apos;t get it any more:</p>
            <UserList users={change.data.loses} className="mt-1 max-h-40 overflow-y-auto" />
          </Note>
        )}
      </div>
    </FormDialog>
  );
}
