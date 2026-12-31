import { shellTitle } from "@loft/domain/CommandShell";
import type { Environment } from "@loft/domain/Environment";
import { Labeled } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import type { SelectOption } from "@loft/ui/select";

/** The one that the user has there, which nobody chose in Loft. */
export const USERS_OWN = "";

interface ShellFieldProps {
  readonly environment: Environment;
  readonly value: string;
  readonly onChange: (shell: string) => void;
}

/** What terminals of people begin with; nothing where there is no choice. */
export function ShellField({ environment: { shell, shells }, value, onChange }: ShellFieldProps) {
  const names = (shells ?? []).map(({ name }) => name);
  // One that is gone by now, or was said by its path.
  const all = shell === undefined || names.includes(shell) ? names : [...names, shell];
  const options: ReadonlyArray<SelectOption> = [
    [USERS_OWN, "Default"],
    ...all.map((name): SelectOption => [name, shellTitle(name)]),
  ];
  return (
    all.length > 1 && (
      <Labeled label="Shell" hint="For terminals that you open. Agents use Bash, or another one when they need it.">
        <Select options={options} value={value} onChange={onChange} />
      </Labeled>
    )
  );
}
