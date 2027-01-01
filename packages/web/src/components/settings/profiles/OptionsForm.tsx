import type { Setup } from "@loft/domain/Profile";
import type { FormField } from "@loft/domain/Request";
import { Button } from "@loft/ui/button";
import { Labeled } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";

import { Select } from "@loft/ui/select";
import { labelFor, withOption } from "@loft/client/models/engineOptions";

interface OptionsFormProps {
  readonly fields: ReadonlyArray<FormField>;
  readonly value: Setup["options"];
  readonly enforced?: Setup["options"] | undefined;
  readonly onChange: (value: Setup["options"]) => void;
}

const USUAL = ["", "Default"] as const;

function Control({
  field,
  value,
  enforced,
  onChange,
}: { readonly field: FormField } & Omit<OptionsFormProps, "fields">) {
  const disabled = enforced !== undefined && Object.hasOwn(enforced, field.name);
  const said = disabled ? enforced[field.name] : value[field.name];
  const written = said === undefined ? "" : typeof said === "string" ? said : JSON.stringify(said);
  const write = (next: string) => {
    onChange(withOption(value, field, next));
  };
  const { type } = field;
  if (type._tag === "Boolean" || type._tag === "Choice") {
    const words =
      type._tag === "Boolean"
        ? ([
            ["true", "Yes"],
            ["false", "No"],
          ] as const)
        : type.options.map((option) => [option.value, option.label] as const);
    return <Select disabled={disabled} value={written} options={[USUAL, ...words]} onChange={write} />;
  }
  return (
    <Input
      {...(type._tag === "Text"
        ? { type: "text" }
        : { type: "number", min: type.least, max: type.most, step: type.integer ? 1 : "any" })}
      disabled={disabled}
      value={written}
      placeholder="Default"
      onChange={(event) => {
        write(event.currentTarget.value);
      }}
    />
  );
}

/** What can be set of an engine alone, from what it says itself. */
export const OptionsForm = ({ fields, value, enforced, onChange }: OptionsFormProps) => (
  <div className="grid gap-4 sm:grid-cols-2">
    {fields.map((field) => (
      <Labeled key={field.name} label={field.label} hint={field.description}>
        <Control field={field} value={value} enforced={enforced} onChange={onChange} />
      </Labeled>
    ))}
  </div>
);

/** What a profile has from before that no field is for any more. It counts still, so it is not hidden. */
export function FormerOptions({ fields, value, onChange }: OptionsFormProps) {
  const former = Object.entries(value).filter(([name]) => !fields.some((field) => field.name === name));
  return former.map(([name, said]) => (
    <div key={name} className="flex items-center gap-2 text-sm">
      <span className="min-w-0 flex-1">
        Set earlier: {labelFor(name)}, {typeof said === "string" ? said : JSON.stringify(said)}
      </span>
      <Button
        size="xs"
        variant="outline"
        aria-label={`Remove ${labelFor(name)}`}
        onClick={() => {
          onChange(Object.fromEntries(Object.entries(value).filter(([one]) => one !== name)));
        }}
      >
        Remove
      </Button>
    </div>
  ));
}
