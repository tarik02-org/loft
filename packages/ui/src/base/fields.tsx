import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { useId } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Input } from "#/base/input.tsx";
import { Label } from "#/base/label.tsx";
import { Switch } from "#/base/switch.tsx";
import { cn } from "#/base/utils.ts";

// The controls of forms, in a dialog or on a page.

const HINT = "text-xs leading-normal font-normal text-pretty text-muted-foreground";

interface LabeledProps {
  /** A word or two; what else there is to say is the hint. */
  readonly label: string;
  readonly hint?: ReactNode;
}

/** A control of a form with its name above it and a hint below. */
export const Labeled = ({
  label,
  isLabelHidden = false,
  hint,
  children,
}: LabeledProps & { readonly isLabelHidden?: boolean; readonly children: ReactNode }) => (
  <Label className="grid content-start gap-1.5">
    {isLabelHidden ? <span className="sr-only">{label}</span> : label}
    {children}
    {hint !== undefined && <span className={HINT}>{hint}</span>}
  </Label>
);

export const Field = ({ label, hint, ...props }: LabeledProps & ComponentProps<typeof Input>) => (
  <Labeled label={label} hint={hint}>
    <Input autoComplete="off" {...props} />
  </Labeled>
);

// A `fieldset` is as wide as what is in it wants to be, which stretched the form for a long placeholder.
const GROUP = "grid min-w-0 grid-cols-1 gap-1.5";
/** As large as `Label`, which grows on a phone. */
const LEGEND = "mb-1.5 text-base/4.5 font-medium sm:text-sm/4";

/** Several controls that belong together, under one name. */
export const FieldGroup = ({ label, hint, children }: LabeledProps & { readonly children: ReactNode }) => (
  <fieldset className={GROUP}>
    <legend className={LEGEND}>{label}</legend>
    {children}
    {hint !== undefined && <p className={HINT}>{hint}</p>}
  </fieldset>
);

interface SwitchFieldProps extends LabeledProps {
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

/** Something that is on or off. */
export const SwitchField = ({ label, hint, checked, onChange }: SwitchFieldProps) => (
  <Label className="flex items-start justify-between gap-6">
    <span className="grid gap-1">
      {label}
      {hint !== undefined && <span className={HINT}>{hint}</span>}
    </span>
    <Switch checked={checked} onCheckedChange={onChange} />
  </Label>
);

export const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};

/** As it was typed: a password may begin or end with a space. */
export const typed = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

const CHIPS = "flex flex-wrap gap-1.5";
const chip = (isChosen: boolean) =>
  cn(
    "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
    isChosen ? "border-primary/50 bg-primary/10" : "text-muted-foreground hover:bg-accent",
  );

interface OneOfProps<Id extends string> extends LabeledProps {
  readonly options: ReadonlyArray<{ readonly id: Id; readonly name: string; readonly mark?: ReactNode }>;
  readonly value: NoInfer<Id> | undefined;
  readonly onChange: (id: Id) => void;
}

/** One of a few things, all in sight; `Select` is for more of them, `Chips` for any number. */
export function OneOf<Id extends string>({ label, hint, options, value, onChange }: OneOfProps<Id>) {
  const legendId = useId();
  return (
    <RadioGroup<Id | null>
      render={<fieldset />}
      aria-labelledby={legendId}
      className={GROUP}
      value={value ?? null}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
    >
      <legend id={legendId} className={LEGEND}>
        {label}
      </legend>
      <div className={CHIPS}>
        {options.map(({ id, name, mark }) => (
          <Radio.Root key={id} value={id} className={cn(chip(id === value), "select-none")}>
            {mark}
            {name}
          </Radio.Root>
        ))}
      </div>
      {hint !== undefined && <p className={HINT}>{hint}</p>}
    </RadioGroup>
  );
}

interface ChipsProps<Id extends string> {
  readonly label: string;
  readonly hint?: string;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly name: string }>;
  readonly selected: ReadonlyArray<NoInfer<Id>>;
  readonly onChange: (selected: ReadonlyArray<Id>) => void;
  /** Shows the place of each, where their order counts. */
  readonly ordered?: boolean;
}

/** Any number of a few things. */
export function Chips<Id extends string>({
  label,
  hint,
  options,
  selected,
  ordered = false,
  onChange,
}: ChipsProps<Id>) {
  return (
    <FieldGroup label={label} hint={hint}>
      <div className={CHIPS}>
        {options.map(({ id, name }) => {
          const position = selected.indexOf(id);
          return (
            <button
              key={id}
              type="button"
              aria-pressed={position !== -1}
              className={chip(position !== -1)}
              onClick={() => {
                onChange(position === -1 ? [...selected, id] : selected.filter((other) => other !== id));
              }}
            >
              {ordered && position !== -1 && <span className="text-xs text-muted-foreground">{position + 1}</span>}
              {name}
            </button>
          );
        })}
      </div>
    </FieldGroup>
  );
}
