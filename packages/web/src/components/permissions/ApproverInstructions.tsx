import type { Said } from "@loft/domain/Settings";
import { settingsParts } from "@loft/domain/SettingsPart";
import { SettingsSection, sourceName } from "@loft/ui/settingsLayout";

import { Instructions } from "#/components/settings/SettingsFields.tsx";

export const { approverInstructions: PART } = settingsParts({
  approverInstructions: {
    title: "Approver instructions",
    description: "What it may approve, and when it has to ask you.",
    words: "prompt custom rules own words automatic approval allow merge always ask",
  },
});

interface ApproverInstructionsProps {
  readonly value: string | undefined;
  /** What the server has of it, where `value` is shown before that. */
  readonly kept: string | undefined;
  /** What wider places say. */
  readonly inherited?: ReadonlyArray<Said<string>>;
  readonly onTell: (text: string) => Promise<unknown> | void;
}

const NONE: ReadonlyArray<Said<string>> = [];

/** What a person lets the approver do in a place, in their own words. */
export const ApproverInstructions = ({
  value = "",
  kept = "",
  inherited = NONE,
  onTell,
}: ApproverInstructionsProps) => (
  <SettingsSection
    {...PART}
    says={[value]}
    plain
    {...(inherited.length === 0
      ? {}
      : {
          description: `Count before those from ${inherited.map(({ source }) => sourceName(source)).join(" and ")}.`,
          more: inherited.map(({ source, value: text }) => (
            <p key={sourceName(source)} className="whitespace-pre-wrap">
              <span className="font-medium">{sourceName(source)}</span>: {text}
            </p>
          )),
          moreLabel: "Show them",
        })}
  >
    <Instructions
      kept={kept}
      label={PART.title}
      placeholder="You may merge pull requests in acme/app once CI is green. Always ask about production."
      rows={3}
      onTell={onTell}
    />
  </SettingsSection>
);
