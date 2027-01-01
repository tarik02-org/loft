import { imageChoices } from "@loft/client/models/imageChoices";
import { useImageModels } from "@loft/client/queries/models";
import { ModelId } from "@loft/domain/Model";
import { NO_IMAGES } from "@loft/domain/Settings";
import type * as Settings from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Select } from "@loft/ui/select";
import { shownValue, fromOrReset, SettingsRow } from "@loft/ui/settingsLayout";

interface ImageModelRowProps {
  readonly part: SettingsPart;
  readonly said: Settings.ImageMaker | undefined;
  /** What the places above this one say. */
  readonly inherited: Settings.Resolved;
  /** What holds in the place, with what it says itself. */
  readonly there: Settings.Resolved;
  readonly onSay: (chosen: Settings.ImageMaker | undefined) => void;
}

/** What makes images for agents, with what does where nobody has chosen. */
export function ImageModelRow({ part, said, inherited, there, onSay }: ImageModelRowProps) {
  const above = inherited.imageModel;
  const chosen = shownValue(said, above);
  const choices = imageChoices(useImageModels(), { settings: there, chosen, isSaidAbove: above !== undefined });
  return (
    <SettingsRow
      {...part}
      words={`${part.words ?? ""} ${choices.find(([value]) => value === chosen)?.[1] ?? ""}`}
      {...fromOrReset(said, above?.source, () => {
        onSay(undefined);
      })}
      control={
        <Select
          aria-label={part.title}
          value={chosen ?? ""}
          options={choices}
          onChange={(value) => {
            onSay(value === "" ? undefined : value === NO_IMAGES ? NO_IMAGES : ModelId.make(value));
          }}
        />
      }
    />
  );
}
