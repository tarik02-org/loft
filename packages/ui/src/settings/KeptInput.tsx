import type { Answering } from "@loft/utils/answering";
import type { ComponentProps } from "react";

import { Input } from "#/base/input.tsx";
import { useKeptField } from "#/page/keptField.ts";

interface KeptInputProps extends Omit<
  ComponentProps<typeof Input>,
  "defaultValue" | "name" | "onBlur" | "onChange" | "onKeyDown" | "value"
> {
  /** What it is called, for who is asked whether to save it. */
  readonly name: string;
  readonly value: string;
  /** Whether it is kept at once, and not with a form. */
  readonly isKept?: boolean;
  /** Told once a person is done with it. What it answers with ends once that is kept. */
  readonly onTell: (value: string) => Answering | void;
}

/** A field of one line that is kept as it is left, and says why it is not taken. */
export function KeptInput({ name, value, isKept = true, onTell, ...input }: KeptInputProps) {
  const { field, onKeyDown, problem } = useKeptField({ name, value, isKept, onTell });
  return (
    <div className="grid justify-items-end gap-1">
      <Input {...input} aria-invalid={problem !== undefined} {...field} onKeyDown={onKeyDown} />
      {problem !== undefined && (
        <p role="alert" className="text-xs text-error-foreground">
          {problem}
        </p>
      )}
    </div>
  );
}
