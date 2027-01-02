import { UNANSWERED } from "@loft/client/projects/projectFacts";
import type { Said, Unanswered } from "@loft/domain/Settings";
import { PERMISSIONS } from "@loft/domain/settingsPages";
import { Select } from "@loft/ui/select";
import { shownValue, fromOrReset, OpenSource, SettingsRow } from "@loft/ui/settingsLayout";

import { useOpenSource } from "#/components/settings/useOpenSource.ts";

const PART = PERMISSIONS.unanswered;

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
