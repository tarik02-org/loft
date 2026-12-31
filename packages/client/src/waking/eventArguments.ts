import { readForm } from "@loft/domain/formFields";
import type { FormField } from "@loft/domain/Request";
import type * as Schema from "effect/Schema";

const [YES, NO] = ["yes", "no"];

/** One that may be left out has three answers. */
const optional = ({ default: _default, ...field }: FormField): FormField => ({
  ...field,
  type: {
    _tag: "Choice",
    several: false,
    options: [
      { value: YES, label: "Yes" },
      { value: NO, label: "No" },
    ],
  },
});

/** An event's arguments as a form. Nothing when a form cannot ask for them, and they have to be written as JSON. */
export function argumentFields(inputSchema: Schema.JsonObject): ReadonlyArray<FormField> | undefined {
  const { fields, unknown } = readForm(inputSchema);
  return unknown.length > 0
    ? undefined
    : fields.map((field) => (field.type._tag === "Boolean" && !field.required ? optional(field) : field));
}

/** What the form was filled with, as the event takes it. */
export const argumentsFrom = (
  inputSchema: Schema.JsonObject,
  values: Readonly<Record<string, Schema.Json>>,
): Record<string, Schema.Json> => {
  const isBoolean = new Set(
    readForm(inputSchema).fields.flatMap(({ name, type }) => (type._tag === "Boolean" ? [name] : [])),
  );
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      isBoolean.has(name) && typeof value === "string" ? value === YES : value,
    ]),
  );
};
