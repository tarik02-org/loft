import { BASH } from "@loft/domain/CommandShell";
import type { Environment } from "@loft/domain/Environment";

/** Which shells an environment has, for an agent. Only where there is something to choose, or no Bash. */
export const shellWords = (shells: Environment["shells"] = []): string => {
  const names = shells.map(({ name }) => name);
  const others = names.filter((name) => name !== BASH);
  return others.length === 0
    ? ""
    : names.includes(BASH)
      ? ` (commands run in Bash, or with \`shell\` in ${others.join(", ")})`
      : ` (no Bash; \`shell\` can be ${others.join(", ")})`;
};
