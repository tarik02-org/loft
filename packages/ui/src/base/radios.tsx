import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";

interface RadiosProps<Id extends string> {
  readonly label: string;
  readonly value: NoInfer<Id> | undefined;
  readonly onChange: (id: Id) => void;
  readonly className?: string;
  readonly children: ReactNode;
}

/** One of several `RadioRow`, which a button elsewhere confirms: the arrows go from one to the next and choose it. */
export const Radios = <Id extends string>({ label, value, onChange, className, children }: RadiosProps<Id>) => (
  <RadioGroup<Id | null>
    aria-label={label}
    value={value ?? null}
    onValueChange={(next) => {
      if (next !== null) {
        onChange(next);
      }
    }}
    className={className}
  >
    {children}
  </RadioGroup>
);

interface RadioRowProps {
  readonly id: string;
  readonly className?: string;
  readonly children: ReactNode;
}

export const RadioRow = ({ id, className, children }: RadioRowProps) => (
  <Radio.Root
    nativeButton
    render={({ children: inside, ...props }) => (
      <button type="button" {...props}>
        {inside}
      </button>
    )}
    value={id}
    className={className}
  >
    {children}
  </Radio.Root>
);
