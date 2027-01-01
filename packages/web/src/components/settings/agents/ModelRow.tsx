import type { Model } from "@loft/domain/Model";
import type { Chosen, Profile } from "@loft/domain/Profile";
import type * as Settings from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { shownValue, fromOrReset, SettingsRow } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";

import { ModelPicker } from "#/components/models/ModelPicker.tsx";

/** What can be chosen in a place. */
export interface OfferedThere {
  readonly models: ReadonlyArray<Model>;
  readonly profiles: ReadonlyArray<Profile>;
}

/** By what a row is found: also by the model that is chosen now, which is seen in the picker. */
export const wordsOf = (
  { words = "" }: SettingsPart,
  chosen: Chosen | undefined,
  { models, profiles }: OfferedThere,
): string => {
  const found =
    typeof chosen === "string"
      ? models.find(({ id }) => id === chosen)
      : profiles.find(({ id }) => id === chosen?.profile);
  return `${words} ${found?.name ?? ""}`;
};

interface ModelRowProps {
  readonly part: SettingsPart;
  /** What is used where nobody says anything. */
  readonly placeholder: string;
  readonly said: Chosen | undefined;
  readonly above: Settings.Said<Chosen> | undefined;
  readonly offered: OfferedThere;
  readonly onSay: (chosen: Chosen | undefined) => void;
}

/** The model of work that may have another one than threads. */
export function ModelRow({ part, placeholder, said, above, offered, onSay }: ModelRowProps) {
  const chosen = shownValue(said, above);
  return (
    <SettingsRow
      {...part}
      words={wordsOf(part, chosen, offered)}
      {...fromOrReset(said, above?.source, () => {
        onSay(undefined);
      })}
      control={
        <ModelPicker
          label={`Model of: ${part.title}`}
          placeholder={placeholder}
          side="bottom"
          efforts={false}
          className={cn("border-border", (said === undefined || above?.source.enforced) && "text-muted-foreground")}
          {...offered}
          agents={false}
          value={chosen === undefined ? undefined : { model: chosen, effort: null }}
          onChange={(choice) => {
            onSay(choice.model);
          }}
        />
      }
    />
  );
}
