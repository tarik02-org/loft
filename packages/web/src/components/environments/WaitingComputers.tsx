import { ENVIRONMENT_NAME, environmentNameFrom } from "@loft/domain/Environment";
import type { WaitingComputer } from "@loft/domain/Computer";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useState } from "react";

import { called } from "#/components/programs/called.ts";

import { useAllowComputer, useDenyComputer, useWaitingComputers } from "@loft/client/queries/computers";

/** Computers that call and that nobody has allowed yet. There is nothing to see while there are none. */
export function WaitingComputers() {
  const waiting = useWaitingComputers().data ?? [];
  const [allowing, setAllowing] = useState<WaitingComputer>();
  return (
    <>
      {waiting.length > 0 && (
        <SettingsSection
          id="waiting"
          title="Waiting for your approval"
          description="Someone is connecting these computers with Loft Link."
        >
          {waiting.map((computer) => (
            <SettingsRow
              key={computer.key}
              id={null}
              title="A computer wants to connect"
              description={`Shows the code ${computer.code}. Calls itself ${called(computer.name)}`}
              control={
                <Button
                  size="xs"
                  onClick={() => {
                    setAllowing(computer);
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
        {allowing === undefined ? undefined : (
          <AllowDialog
            computer={allowing}
            onClose={() => {
              setAllowing(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

function AllowDialog({
  computer: { key, name, code },
  onClose,
}: {
  readonly computer: WaitingComputer;
  readonly onClose: () => void;
}) {
  const allow = useAllowComputer();
  const deny = useDenyComputer();
  const zones = useZonesField({ of: "use", first: undefined });
  return (
    <FormDialog
      title="Connect this computer to Loft?"
      description="Allow it only if the computer in front of you shows the same code."
      action="Allow"
      refusal={
        <Button
          variant="destructive-outline"
          disabled={deny.isPending}
          onClick={() => {
            deny.mutate(key, { failed: "Couldn't decline the computer", onSuccess: onClose });
          }}
        >
          Decline
        </Button>
      }
      onSubmit={(form) => allow.mutateAsync({ key, name: text(form, "name"), zones: zones.zones })}
      onClose={onClose}
    >
      <p aria-label="Code" className="font-mono text-2xl tracking-widest">
        {code}
      </p>
      <Field
        label="Name"
        hint="Agents use this name."
        name="name"
        required
        {...ENVIRONMENT_NAME}
        defaultValue={environmentNameFrom(name)}
      />
      {zones.field}
      <p className="text-xs text-muted-foreground">
        It calls itself {called(name)}. Agents only see folders allowed on the computer itself.
      </p>
    </FormDialog>
  );
}
