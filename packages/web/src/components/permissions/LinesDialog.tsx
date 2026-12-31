import type { Line } from "@loft/domain/Permission";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { useState } from "react";
import type { ReactNode } from "react";

import { LinesField } from "#/components/permissions/Lines.tsx";

interface Named {
  readonly name: string;
  readonly lines: ReadonlyArray<Line>;
}

interface LinesDialogProps {
  readonly title: string;
  readonly from: Named | undefined;
  /** What only a level has, or only a policy. */
  readonly children: ReactNode;
  readonly onSave: (wanted: Named) => Promise<unknown>;
  readonly onClose: () => void;
}

/** Changes a level or a policy, or makes a new one. */
export function LinesDialog({ title, from, children, onSave, onClose }: LinesDialogProps) {
  const [lines, setLines] = useState(from?.lines ?? []);
  return (
    <FormDialog title={title} onClose={onClose} onSubmit={(form) => onSave({ name: text(form, "name"), lines })}>
      <Field label="Name" name="name" defaultValue={from?.name} required maxLength={40} />
      <LinesField value={lines} onChange={setLines} />
      {children}
    </FormDialog>
  );
}
