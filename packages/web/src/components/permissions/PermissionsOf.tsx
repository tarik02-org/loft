import { useSayEverywhere } from "@loft/client/queries/policies";
import { usePolicies } from "@loft/client/queries/lists";
import { wordEverywhere } from "@loft/client/settings/everywhere";
import { WORDS } from "@loft/domain/accessWords";
import { ToolWord } from "@loft/domain/ToolWords";
import type { PermissionsOfProps } from "@loft/plugin/kit/PermissionsOf";
import { FormDialog } from "@loft/ui/dialogs";
import { FieldGroup } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import * as Schema from "effect/Schema";
import { useState } from "react";

const UNSAID = "unsaid";
const isToolWord = Schema.is(ToolWord);

/** What agents may do with something, said beside it. The lines are those of policies. */
export function PermissionsOf({ title, policy, things, onClose }: PermissionsOfProps) {
  const policies = usePolicies();
  const say = useSayEverywhere(policy);
  /** What the person has chosen here, by its place in the list. */
  const [chosen, setChosen] = useState<ReadonlyMap<number, ToolWord | typeof UNSAID>>(new Map());
  return (
    <FormDialog
      title={title}
      onClose={onClose}
      onSubmit={() =>
        say.mutateAsync(
          things.flatMap(({ things: those }, at) => {
            const word = chosen.get(at);
            return word === undefined ? [] : [{ things: those, word: word === UNSAID ? undefined : word }];
          }),
        )
      }
    >
      {things.map(({ label, things: those }, at) => {
        const said = wordEverywhere(policies, those);
        return (
          <FieldGroup key={label} label={label}>
            <Select
              aria-label={label}
              value={chosen.get(at) ?? (isToolWord(said) ? said : UNSAID)}
              options={[[UNSAID, "Default"], ...ToolWord.literals.map((word) => [word, WORDS[word]] as const)]}
              onChange={(word) => {
                setChosen(new Map([...chosen, [at, word]]));
              }}
            />
          </FieldGroup>
        );
      })}
    </FormDialog>
  );
}
