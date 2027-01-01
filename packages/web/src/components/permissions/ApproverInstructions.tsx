import { settingsParts } from "@loft/domain/SettingsPart";
import { InstructionsSection } from "#/components/settings/SettingsFields.tsx";

export const { approverInstructions: PART } = settingsParts({
  approverInstructions: {
    title: "Approver instructions",
    description: "What it may approve, and when it has to ask you.",
    words: "prompt custom rules own words automatic approval allow merge always ask",
  },
});

export const ApproverInstructions = () => (
  <InstructionsSection
    name="approverInstructions"
    part={PART}
    prefix="Count before those from"
    placeholder="You may merge pull requests in acme/app once CI is green. Always ask about production."
    rows={3}
  />
);
