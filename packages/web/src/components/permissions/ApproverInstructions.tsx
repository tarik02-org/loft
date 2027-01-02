import { PERMISSIONS } from "@loft/domain/settingsPages";
import { InstructionsSection } from "#/components/settings/SettingsFields.tsx";

const PART = PERMISSIONS.approverInstructions;

export const ApproverInstructions = () => (
  <InstructionsSection
    name="approverInstructions"
    part={PART}
    prefix="Count before those from"
    placeholder="You may merge pull requests in acme/app once CI is green. Always ask about production."
    rows={3}
  />
);
