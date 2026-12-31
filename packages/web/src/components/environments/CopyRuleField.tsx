import type { CopyRule } from "@loft/domain/FileSettings";
import { Labeled } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import type { SelectOption } from "@loft/ui/select";

const RULES: ReadonlyArray<SelectOption<CopyRule>> = [
  ["always", "Always"],
  ["bySize", "By size"],
  ["never", "Never"],
];

interface CopyRuleFieldProps {
  readonly value: CopyRule;
  readonly onChange: (rule: CopyRule) => void;
}

/** Whether files that agents show from an environment are copied to Loft. */
export const CopyRuleField = ({ value, onChange }: CopyRuleFieldProps) => (
  <Labeled label="Copy files that agents show" hint="Other files are read from the environment when you open them.">
    <Select options={RULES} value={value} onChange={onChange} />
  </Labeled>
);
