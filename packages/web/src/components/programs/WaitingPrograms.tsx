import type { WaitingProgram } from "@loft/domain/Auth";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useState } from "react";

import { called } from "#/components/programs/called.ts";
import { useLetProgramIn, useRefuseProgram, useWaitingPrograms } from "@loft/client/auth/auth";

/** Computers without a browser on which somebody signs in. There is nothing to see while there are none. */
export function WaitingPrograms() {
  const waiting = useWaitingPrograms().data ?? [];
  const [answering, setAnswering] = useState<WaitingProgram>();
  return (
    <>
      {waiting.length > 0 && (
        <SettingsSection
          id="waiting"
          title="Waiting to sign in"
          description="Someone ran “loft login” on these computers."
        >
          {waiting.map((program) => (
            <SettingsRow
              key={program.code}
              id={null}
              title="A computer wants to sign in"
              description={`Shows the code ${program.code}. Calls itself ${called(program.name)}`}
              control={
                <Button
                  size="xs"
                  onClick={() => {
                    setAnswering(program);
                  }}
                >
                  Review…
                </Button>
              }
            />
          ))}
        </SettingsSection>
      )}
      <DialogPresence>
        {answering === undefined ? undefined : (
          <LetInDialog
            program={answering}
            onClose={() => {
              setAnswering(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

function LetInDialog({
  program: { code, name },
  onClose,
}: {
  readonly program: WaitingProgram;
  readonly onClose: () => void;
}) {
  const letIn = useLetProgramIn();
  const refuse = useRefuseProgram();
  return (
    <FormDialog
      title="Let this computer act for you in Loft?"
      description="Allow it only if the computer in front of you shows the same code."
      action="Allow"
      refusal={
        <Button
          variant="destructive-outline"
          disabled={refuse.isPending}
          onClick={() => {
            refuse.mutate(code, { failed: "Couldn't decline the computer", onSuccess: onClose });
          }}
        >
          Decline
        </Button>
      }
      onSubmit={(form) => letIn.mutateAsync({ code, name: text(form, "name") })}
      onClose={onClose}
    >
      <p aria-label="Code" className="font-mono text-2xl tracking-widest">
        {code}
      </p>
      <Field label="Name" name="name" required maxLength={100} defaultValue={name} />
    </FormDialog>
  );
}
