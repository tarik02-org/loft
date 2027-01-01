import { UNANSWERED } from "@loft/client/projects/projectFacts";
import type { Said, Unanswered } from "@loft/domain/Settings";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Select } from "@loft/ui/select";
import { shownValue, fromOrReset, OpenSource, SettingsRow } from "@loft/ui/settingsLayout";

import { useOpenSource } from "#/components/settings/useOpenSource.ts";

export const { unanswered: PART } = settingsParts({
  unanswered: {
    title: "When you don't answer",
    description:
      "After 2 to 10 minutes, depending on the risk, agents continue with something else. Nothing is allowed by that, and you can still answer.",
    words: "requests approvals timeout wait time block unanswered continue go on allow decline",
  },
});

interface UnansweredRowProps {
  readonly said: Unanswered | undefined;
  readonly above?: Said<Unanswered> | undefined;
  readonly onSay: (next: Unanswered | undefined) => void;
}

/** What agents do in a place while nobody answers whether they may do something. */
export function UnansweredRow({ said, above, onSay }: UnansweredRowProps) {
  const openSource = useOpenSource("permissions");
  return (
    <OpenSource value={openSource}>
      <SettingsRow
        {...PART}
        {...fromOrReset(said, above?.source, () => {
          onSay(undefined);
        })}
        control={
          <Select<Unanswered>
            aria-label={PART.title}
            value={shownValue(said, above) ?? "goOn"}
            options={[
              ["goOn", UNANSWERED.goOn],
              ["wait", UNANSWERED.wait],
            ]}
            onChange={onSay}
          />
        }
      />
    </OpenSource>
  );
}
