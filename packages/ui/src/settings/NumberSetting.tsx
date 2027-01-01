import { unheard } from "@loft/utils/answering";
import type { Said } from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";

import { KeptInput } from "#/settings/KeptInput.tsx";
import { shownValue, fromOrReset, SettingsRow } from "#/settings/settingsLayout.tsx";

interface NumberSettingProps {
  readonly part: SettingsPart;
  /** What this place says; nothing if it is from elsewhere. */
  readonly said: number | undefined;
  readonly above: Said<number> | undefined;
  /** Where nobody says anything. */
  readonly usual: number;
  readonly min: number;
  readonly max: number;
  /** Whether each change is kept at once, and not with a form. */
  readonly isKept?: boolean;
  /** What it answers with ends once that is kept. */
  readonly onSay: (value: number | undefined) => Promise<unknown> | void;
}

/** A setting that is a number, as it is said here or comes from above. */
export function NumberSetting({ part, said, above, usual, min, max, isKept = false, onSay }: NumberSettingProps) {
  const shown = shownValue(said, above) ?? usual;
  return (
    <SettingsRow
      {...part}
      {...fromOrReset(said, above?.source, () => {
        unheard(onSay(undefined));
      })}
      control={
        <KeptInput
          name={part.title}
          value={String(shown)}
          isKept={isKept}
          onTell={(text) => (Number(text) === shown ? undefined : onSay(Number(text)))}
          type="number"
          required
          min={min}
          max={max}
          aria-label={`${part.title}: ${part.description ?? ""}`}
          className="w-20 tabular-nums [&_input]:text-end"
        />
      }
    />
  );
}
