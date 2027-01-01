import { NO_APPROVER } from "@loft/domain/Settings";
import type { Resolved, Settings } from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Select } from "@loft/ui/select";
import { fromOrReset, OpenSource, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { ChangedContext } from "@loft/ui/settingsSearch";
import { useContext } from "react";

import { PresetPlace, useStoredSettings } from "#/components/settings/place.tsx";
import { PART as INSTRUCTIONS, ApproverInstructions } from "#/components/permissions/ApproverInstructions.tsx";
import { useApprovers } from "#/components/permissions/useApprovers.ts";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";

export const { approver: PART } = settingsParts({
  approver: {
    title: "Approver",
    description: "Approves what your own messages ask for.",
    words: "before you are asked automatic approval small model decides automatic allow nobody",
  },
});

interface ApproverSettingsProps {
  readonly value: Settings;
  readonly kept: Settings;
  readonly inherited: Resolved;
  readonly onChange: (wanted: Settings) => void;
  readonly onSave: (wanted: Settings) => Promise<unknown>;
}

export function ApproverSettings({ value, kept, inherited, onChange, onSave }: ApproverSettingsProps) {
  const openSource = useOpenSource("permissions");
  const { choices, chosen, isOn } = useApprovers(value.approver ?? inherited.approver?.value);
  const onlyChanged = useContext(ChangedContext);
  const stored = useStoredSettings();
  const preset = useContext(PresetPlace);
  const instructions = isOn || ((onlyChanged || preset !== undefined) && stored.approverInstructions !== undefined);
  if (chosen === undefined && !instructions) {
    return null;
  }

  const choose = (approver: string | undefined) => {
    onChange(withSaid(value, { approver }));
  };

  return (
    <>
      {chosen !== undefined && (
        <SettingsSection id={null} title="Automatic approval">
          <OpenSource value={(source) => openSource(source, PART.id)}>
            <SettingsRow
              {...PART}
              {...fromOrReset(value.approver, inherited.approver?.source, () => choose(undefined))}
              description={isOn ? PART.description : undefined}
              control={
                <Select<string>
                  aria-label={PART.title}
                  value={chosen}
                  says={isOn || chosen === NO_APPROVER ? undefined : `${chosen} (unavailable)`}
                  options={[...choices, [NO_APPROVER, "Off"]]}
                  onChange={choose}
                />
              }
            />
          </OpenSource>
        </SettingsSection>
      )}
      {instructions && (
        <OpenSource value={(source) => openSource(source, INSTRUCTIONS.id)}>
          <ApproverInstructions
            value={value.approverInstructions}
            kept={kept.approverInstructions}
            inherited={inherited.approverInstructions}
            onTell={(approverInstructions) => onSave(withSaid(value, { approverInstructions }))}
          />
        </OpenSource>
      )}
    </>
  );
}
