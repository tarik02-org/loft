import type { Draft, Entered } from "@loft/client/requests/form";
import { chosenIn, enteredAtFirst, filled, MOST_ROWS } from "@loft/client/requests/form";
import { showHidden } from "@loft/domain/hiddenText";
import { limitOf } from "@loft/domain/Request";
import type { FormField } from "@loft/domain/Request";
import { Chips } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Switch } from "@loft/ui/switch";
import { useId } from "react";
import type { ReactNode } from "react";

import { ChoiceRows } from "@loft/ui/ChoiceRows";

interface FormFieldsProps {
  readonly fields: ReadonlyArray<FormField>;
  readonly entered: Draft["entered"];
  /** Whether what is wrong is shown. */
  readonly tried: boolean;
  /** The field that numbers choose in. */
  readonly numbered?: string | undefined;
  readonly onChange: (name: string, value: Entered) => void;
}

/** What `filled` reads. */
export function FormFields({ fields, entered, tried, numbered, onChange }: FormFieldsProps) {
  const { problems } = filled(fields, entered);
  return (
    <div className="grid gap-4">
      {fields.map((field) => (
        <FieldOf
          key={field.name}
          field={field}
          value={entered[field.name] ?? enteredAtFirst(field)}
          isNumbered={field.name === numbered}
          problem={tried ? problems.get(field.name) : undefined}
          onChange={(value) => {
            onChange(field.name, value);
          }}
        />
      ))}
    </div>
  );
}

const INPUT_TYPES = { email: "email", uri: "url", date: "date", "date-time": "datetime-local" } as const;

interface FieldOfProps {
  readonly field: FormField;
  readonly value: Entered;
  readonly isNumbered: boolean;
  readonly problem: string | undefined;
  readonly onChange: (value: Entered) => void;
}

function FieldOf({ field, value, isNumbered, problem, onChange }: FieldOfProps) {
  const { type, required } = field;
  const id = useId();
  const label = showHidden(`${field.label}${required || type._tag === "Boolean" ? "" : " (optional)"}`);
  const limit = limitOf(type);
  const hints = (
    <div id={`${id}-hints`} className="grid gap-1 text-xs empty:hidden">
      {field.description !== undefined && (
        <p className="wrap-anywhere text-muted-foreground">{showHidden(field.description)}</p>
      )}
      {limit !== undefined && problem !== limit && <p className="text-muted-foreground">{limit}</p>}
      {problem !== undefined && <p className="text-error-foreground">{problem}</p>}
    </div>
  );
  if (type._tag === "Choice") {
    const chosen = typeof value === "string" ? [value] : typeof value === "boolean" ? [] : value;
    const { options, several } = type;
    return (
      <div className="grid gap-1.5">
        {options.length > MOST_ROWS ? (
          <Chips
            label={label}
            options={options.map((option) => ({ id: option.value, name: showHidden(option.label) }))}
            selected={chosen}
            onChange={(ids) => {
              // One that is chosen alone can be let go of again.
              onChange(several ? ids : (ids.at(-1) ?? ""));
            }}
          />
        ) : (
          <>
            <span className="font-medium wrap-anywhere">{label}</span>
            <ChoiceRows
              label={label}
              options={options.map((option) => ({ id: option.value, label: option.label }))}
              several={several}
              selected={chosen}
              isNumbered={isNumbered}
              onChoose={(option) => {
                onChange(chosenIn(field, value, option));
              }}
            />
          </>
        )}
        {hints}
      </div>
    );
  }
  let control: ReactNode;
  if (type._tag === "Boolean") {
    control = (
      <Switch
        id={id}
        aria-describedby={`${id}-hints`}
        className="justify-self-start"
        checked={value === true}
        onCheckedChange={onChange}
      />
    );
  } else {
    control = (
      <Input
        id={id}
        aria-describedby={`${id}-hints`}
        aria-invalid={problem !== undefined}
        autoComplete="off"
        // A number's own field drops what is no number, and nobody could be told of it.
        {...(type._tag === "Number"
          ? { type: "text", inputMode: type.integer ? "numeric" : "decimal" }
          : { type: type.format === undefined ? "text" : INPUT_TYPES[type.format] })}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => {
          onChange(event.currentTarget.value);
        }}
      />
    );
  }
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="font-medium wrap-anywhere">
        {label}
      </label>
      {control}
      {hints}
    </div>
  );
}
