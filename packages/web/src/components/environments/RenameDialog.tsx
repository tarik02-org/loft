import { useSaveEnvironment } from "@loft/client/queries/environments";
import { ENVIRONMENT_NAME, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { FormDialog } from "@loft/ui/dialogs";
import { Field } from "@loft/ui/fields";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useState } from "react";

const isEnvironmentName = Schema.is(EnvironmentName);

interface RenameDialogProps {
  readonly environment: Environment;
  readonly onClose: () => void;
}

/** Gives a sandbox a name of its own, which agents address it by and row cards show instead of its size. */
export function RenameDialog({ environment, onClose }: RenameDialogProps) {
  const save = useSaveEnvironment();
  const [name, setName] = useState<string>(environment.name);
  const trimmed = name.trim();

  return (
    <FormDialog
      title={`Rename ${environment.name}`}
      action="Rename"
      onClose={onClose}
      onSubmit={() => {
        if (trimmed === environment.name) {
          return Effect.void;
        }
        if (!isEnvironmentName(trimmed)) {
          return Effect.fail({ message: ENVIRONMENT_NAME.title });
        }
        const { id, target, zones, copies, folder, shell } = environment;
        return Effect.asVoid(
          save.run({
            id,
            name: trimmed,
            target: target._tag === "Made" ? { ...target, isNamed: true } : target,
            zones,
            ...(copies === undefined ? {} : { copies }),
            ...(folder === undefined ? {} : { folder }),
            ...(shell === undefined ? {} : { shell }),
          }),
        );
      }}
    >
      <Field
        label="Name"
        hint="Agents use this name."
        name="name"
        required
        {...ENVIRONMENT_NAME}
        value={name}
        onChange={({ target }) => {
          setName(target.value);
        }}
      />
    </FormDialog>
  );
}
