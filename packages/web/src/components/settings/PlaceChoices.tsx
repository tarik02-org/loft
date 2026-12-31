import { readBy } from "@loft/utils/answering";
import { withSaid } from "@loft/domain/SettingsChange";
import type * as Settings from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import type { ZoneId } from "@loft/domain/Zone";
import { ask } from "@loft/plugin/host/ask";
import type { PlaceOption } from "@loft/plugin/client/PlaceOptions";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { fromOrReset, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";
import * as JsonText from "@loft/utils/JsonText";
import { skipToken, useQuery } from "@tanstack/react-query";
import type * as Schema from "effect/Schema";
import { useState } from "react";

type Options = NonNullable<Settings.Settings["pluginOptions"]>;

export interface PlaceChoicesProps {
  readonly options: ReadonlyArray<PlaceOption>;
  readonly own: Options;
  readonly inherited: Settings.Resolved["pluginOptions"];
  /** The zone that the place is, or is in; none if it is for all. */
  readonly zoneId?: ZoneId | undefined;
  readonly onChange: (own: Options) => void;
}

interface PlaceChoiceProps extends Omit<PlaceChoicesProps, "options"> {
  readonly option: PlaceOption;
}

/** No choice is called so: each is written as JSON. */
const OTHER = "other";

interface OtherDialogProps {
  readonly title: string;
  readonly other: NonNullable<PlaceOption["other"]>;
  readonly onSay: (value: Schema.Json) => void;
  readonly onClose: () => void;
}

const OtherDialog = ({ title, other: { label, placeholder, read, not }, onSay, onClose }: OtherDialogProps) => (
  <FormDialog
    title={title}
    action="Choose"
    onClose={onClose}
    onSubmit={(form) =>
      readBy(() => {
        const value = read(text(form, "other"));
        if (value === undefined) {
          throw new Error(not);
        }
        onSay(value);
      })
    }
  >
    <Field label={label} name="other" placeholder={placeholder} required autoFocus />
  </FormDialog>
);

interface ProblemsProps {
  readonly name: string;
  readonly value: Schema.Json;
  readonly problems: NonNullable<PlaceOption["problems"]>;
}

function Problems({ name, value, problems }: ProblemsProps) {
  const { data = [] } = useQuery({
    queryKey: ["problems of an option", name, value],
    queryFn: () => ask(problems(value)),
    retry: false,
  });
  return data.map((problem) => (
    <p key={problem} role="alert" className="pt-1 text-xs text-warning-foreground max-md:text-sm">
      {problem}
    </p>
  ));
}

const NO_MORE: ReadonlyArray<PlaceOption["choices"][0]> = [];

function PlaceChoice({ option, own, inherited, zoneId, onChange }: PlaceChoiceProps) {
  const { name, part, choices: always, more, other, problems } = option;
  const { data: found = NO_MORE, isPending } = useQuery({
    queryKey: ["choices of an option", name, zoneId],
    queryFn: more === undefined ? skipToken : () => ask(more(zoneId)),
    retry: false,
  });
  const choices = [...always, ...found];
  const [isWriting, setIsWriting] = useState(false);
  const said = own[name];
  const above = inherited.get(name);
  const value = said ?? above?.value ?? always[0].value;
  const onSay = (next: Schema.Json | undefined) => {
    onChange(withSaid(own, { [name]: next }));
  };
  const shown = JsonText.of(value);
  const offered = choices.map((one) => [JsonText.of(one.value), one.name] as const);
  return (
    <SettingsRow
      {...part}
      {...fromOrReset(said, above?.source, () => {
        onSay(undefined);
      })}
      control={
        <Select
          aria-label={part.title}
          value={shown}
          className={cn(said === undefined && "text-muted-foreground")}
          options={[
            ...offered,
            ...(offered.some(([one]) => one === shown)
              ? []
              : other !== undefined
                ? [[shown, other.nameOf(value)] as const]
                : more !== undefined
                  ? [[shown, isPending ? "" : "No longer available"] as const]
                  : []),
            ...(other === undefined ? [] : [[OTHER, "Other…"] as const]),
          ]}
          onChange={(next) => {
            if (next === OTHER) {
              setIsWriting(true);
            } else if (next !== shown) {
              onSay(choices.find((one) => JsonText.of(one.value) === next)?.value);
            }
          }}
        />
      }
    >
      {problems !== undefined && <Problems name={name} value={value} problems={problems} />}
      <DialogPresence>
        {isWriting && other !== undefined ? (
          <OtherDialog
            title={part.title}
            other={other}
            onSay={onSay}
            onClose={() => {
              setIsWriting(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </SettingsRow>
  );
}

const bySection = (options: ReadonlyArray<PlaceOption>) => [...Map.groupBy(options, ({ section }) => section)];

/** The sections of what one can choose, and what is in them. */
export const partsOfChoices = (options: ReadonlyArray<PlaceOption>): ReadonlyArray<SettingsPart> =>
  bySection(options).flatMap(([section, within]) => [section].concat(within.map(({ part }) => part)));

/** What plugins let one choose in a place, each section with all that is in it. */
export const PlaceChoices = ({ options, ...place }: PlaceChoicesProps) =>
  bySection(options).map(([section, within]) => (
    <SettingsSection key={section.id} {...section}>
      {within.map((option) => (
        <PlaceChoice key={option.name} option={option} {...place} />
      ))}
    </SettingsSection>
  ));
