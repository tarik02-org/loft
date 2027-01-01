import { useLevels } from "@loft/client/queries/lists";
import { choosable, levelNamed } from "@loft/domain/Level";
import { USUAL_LEVEL } from "@loft/domain/LevelId";
import type { LevelId } from "@loft/domain/LevelId";
import type * as Settings from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { Select } from "@loft/ui/select";
import { shownValue, fromOrReset, OpenSource, SettingsRow } from "@loft/ui/settingsLayout";

import { useOpenSource } from "#/components/settings/useOpenSource.ts";

interface LevelRowProps {
  readonly part: SettingsPart;
  readonly said: LevelId | undefined;
  readonly above?: Settings.Said<LevelId> | undefined;
  readonly onSay: (level: LevelId | undefined) => void;
}

/** The level that a place says. */
export function LevelRow({ part, said, above, onSay }: LevelRowProps) {
  const made = useLevels();
  // Beside the rules, and not with the other settings of a place.
  const openSource = useOpenSource("permissions");
  return (
    <OpenSource value={openSource}>
      <SettingsRow
        {...part}
        {...fromOrReset(said, above?.source, () => {
          onSay(undefined);
        })}
        control={
          <Select
            aria-label={part.title}
            value={levelNamed(made, shownValue(said, above) ?? USUAL_LEVEL).id}
            options={choosable(made).map(({ id, name }) => [id, name, <LevelIcon key={id} level={id} />] as const)}
            onChange={onSay}
          />
        }
      />
    </OpenSource>
  );
}
