import { LONGEST_PURPOSE } from "@loft/domain/Profile";
import { withSaid } from "@loft/domain/SettingsChange";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { modelOfRole, ROLE_PURPOSES } from "@loft/domain/SubagentRole";
import type { RoleSettings, SaidRole, SubagentRole } from "@loft/domain/SubagentRole";
import { KeptInput } from "@loft/ui/KeptInput";
import { fromOrReset, Override, SettingsRow, shownValue } from "@loft/ui/settingsLayout";
import { cn } from "@loft/ui/utils";

import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { wordsOf } from "#/components/settings/agents/ModelRow.tsx";
import type { OfferedThere } from "#/components/settings/agents/ModelRow.tsx";

interface RoleRowProps {
  readonly part: SettingsPart;
  readonly role: SubagentRole;
  readonly said: RoleSettings | undefined;
  readonly above: SaidRole;
  readonly offered: OfferedThere;
  readonly onSay: (said: RoleSettings | undefined) => void;
  /** The same for what is typed: it ends once that is kept. */
  readonly onTell: (said: RoleSettings) => Promise<unknown>;
}

/** The model of subagents for one kind of work, and what agents read of when that is meant. */
export function RoleRow({ part, role, said: saidHere, above, offered, onSay, onTell }: RoleRowProps) {
  const said = saidHere ?? {};
  const here = modelOfRole(said);
  const chosen = shownValue(here, above.model);
  const purpose = shownValue(said.purpose, above.purpose) ?? ROLE_PURPOSES[role];
  const from = above.model?.source ?? above.purpose?.source;
  const isSaid = here !== undefined || said.purpose !== undefined;

  return (
    <SettingsRow
      {...part}
      words={`${wordsOf(part, chosen?.model, offered)} ${purpose}`}
      description={chosen === undefined ? purpose : part.description}
      {...fromOrReset(isSaid ? said : undefined, from, () => onSay(undefined))}
      control={
        <ModelPicker
          label={`Model of: ${part.title}`}
          placeholder="Not set"
          side="bottom"
          className={cn(
            "border-border",
            (here === undefined || above.model?.source.enforced) && "text-muted-foreground",
          )}
          {...offered}
          agents={false}
          value={chosen === undefined ? undefined : { model: chosen.model, effort: chosen.effort ?? null }}
          onChange={({ model, effort }) => {
            onSay(
              withSaid<RoleSettings>(said, {
                model,
                effort: typeof model === "string" ? (effort ?? undefined) : undefined,
              }),
            );
          }}
        />
      }
    >
      {chosen !== undefined && (
        <Override from={above.model?.source.enforced ? above.model.source : above.purpose?.source}>
          <div className="pt-2 *:justify-items-stretch">
            <KeptInput
              name={`What ${part.title} is for`}
              aria-label={`What it is for: ${part.title}`}
              value={purpose}
              maxLength={LONGEST_PURPOSE}
              onTell={(text) =>
                onTell(
                  withSaid<RoleSettings>(said, { purpose: text === ROLE_PURPOSES[role] ? undefined : text.trim() }),
                )
              }
            />
          </div>
        </Override>
      )}
    </SettingsRow>
  );
}
