import type { Saying } from "@loft/domain/SettingsChange";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { HARNESSES, LOFT_ITSELF, PLUGINS, SKILLS } from "@loft/domain/Updatable";
import type { Updatable } from "@loft/domain/Updatable";
import { DEFAULT_RELEASE_AGE_DAYS } from "@loft/domain/Update";
import type { UpdateSettings } from "@loft/domain/Update";
import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, Labeled, text } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { answerOf } from "@loft/utils/answering";
import * as Plural from "@loft/utils/Plural";
import { useState } from "react";

const KINDS = new Set([LOFT_ITSELF, HARNESSES, PLUGINS, SKILLS]);
const RULES = [
  ["manual", "Manual only"],
  ["immediate", "No wait"],
  ["custom", "Custom wait"],
  ["default", "Use default"],
] as const;

type Rule = (typeof RULES)[number][0];
type Exception = NonNullable<UpdateSettings["exceptions"]>[string];

type Editing =
  | { readonly _tag: "Default" }
  | { readonly _tag: "Add"; readonly id: string; readonly choices: ReadonlyArray<readonly [string, string]> }
  | { readonly _tag: "Edit"; readonly id: string; readonly before: Exception };

const label = (value: Exception) =>
  value === "manual" ? "Manual only" : value === "immediate" || value === 0 ? "No wait" : Plural.count(value, "day");

interface ReleaseAgeProps {
  readonly part: SettingsPart;
  readonly updates: UpdateSettings;
  readonly things: ReadonlyArray<Updatable>;
  readonly onSave: (said: Saying<UpdateSettings>) => Promise<unknown>;
}

const Days = ({ days }: { readonly days: number }) => (
  <Field
    name="days"
    label="Minimum release age in days"
    type="number"
    min={0}
    step={1}
    required
    defaultValue={days}
    hint="0 means no wait."
  />
);

export function ReleaseAge({ part, updates, things, onSave }: ReleaseAgeProps) {
  const { minimumReleaseAgeDays: days = DEFAULT_RELEASE_AGE_DAYS, exceptions = {} } = updates;
  const [editing, setEditing] = useState<Editing>();
  const close = () => setEditing(undefined);
  const names = new Map<string, string>(
    things
      .filter(({ kind }) => KINDS.has(kind))
      .map(({ id, name, at, kind }) => [
        id,
        kind === LOFT_ITSELF ? name : `${at === null ? name : `${name} on ${at}`} · ${id}`,
      ]),
  );
  const available = [...names].filter(([id]) => exceptions[id] === undefined);
  const first = available[0]?.[0];
  const [rule, setRule] = useState<Rule>("manual");

  const edit = (choice: Exclude<Editing, { _tag: "Default" }>) => {
    const value = choice._tag === "Edit" ? choice.before : "manual";
    setRule(typeof value === "number" ? "custom" : value);
    setEditing(choice);
  };

  return (
    <SettingsSection
      {...part}
      action={
        first !== undefined && (
          <Button variant="outline" size="xs" onClick={() => edit({ _tag: "Add", id: first, choices: available })}>
            Add exception
          </Button>
        )
      }
    >
      <SettingsRow
        id={null}
        title="Minimum release age"
        description="Security updates and releases without a date skip the wait."
        state={label(days)}
        onOpen={() => setEditing({ _tag: "Default" })}
      />
      {Object.entries(exceptions).map(([id, value]) => (
        <SettingsRow
          key={id}
          id={null}
          title={names.get(id) ?? id}
          state={label(value)}
          onOpen={() => edit({ _tag: "Edit", id, before: value })}
        />
      ))}
      <DialogPresence>
        {editing?._tag === "Default" ? (
          <FormDialog
            title="Minimum release age"
            onClose={close}
            onSubmit={(form) => answerOf(() => onSave({ minimumReleaseAgeDays: Number(text(form, "days")) }))}
          >
            <Days days={days} />
          </FormDialog>
        ) : editing !== undefined ? (
          <FormDialog
            title={editing._tag === "Add" ? "Add exception" : "Edit exception"}
            onClose={close}
            onSubmit={(form) => {
              const next = { ...exceptions };
              if (rule === "default") {
                delete next[editing.id];
              } else {
                next[editing.id] = rule === "custom" ? Number(text(form, "days")) : rule;
              }
              return answerOf(() => onSave({ exceptions: next }));
            }}
          >
            {editing._tag === "Add" ? (
              <Labeled label="Item">
                <Select
                  aria-label="Item"
                  options={editing.choices}
                  value={editing.id}
                  onChange={(id) => setEditing({ ...editing, id })}
                />
              </Labeled>
            ) : (
              <p className="break-words text-sm">{names.get(editing.id) ?? editing.id}</p>
            )}
            <Labeled label="Automatic updates" hint="Changing the wait doesn't turn on automatic updates.">
              <Select
                aria-label="Automatic updates"
                options={RULES.filter(([key]) => editing._tag === "Edit" || key !== "default")}
                value={rule}
                onChange={setRule}
              />
            </Labeled>
            {rule === "custom" && (
              <Days days={editing._tag === "Edit" && typeof editing.before === "number" ? editing.before : days} />
            )}
          </FormDialog>
        ) : undefined}
      </DialogPresence>
    </SettingsSection>
  );
}
