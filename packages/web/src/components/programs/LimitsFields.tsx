import { Button } from "@loft/ui/button";
import { Chips, FieldGroup, OneOf } from "@loft/ui/fields";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { levelNamed } from "@loft/domain/Level";
import { visibleLevels } from "@loft/domain/LevelList";
import { PlusIcon, XIcon } from "lucide-react";
import { Fragment } from "react";

import { withOneMore } from "@loft/client/programs/accessLimits";
import type { GrantDraft, LimitsDraft } from "@loft/client/programs/accessLimits";
import { ProjectChips } from "#/components/projects/ProjectChips.tsx";
import { useLevels, useSettings, useZones } from "@loft/client/queries/lists";

interface LimitsFieldsProps {
  readonly value: LimitsDraft;
  readonly onChange: (value: LimitsDraft) => void;
}

const WHAT_AGENTS_DO =
  "Agents do what this app asks, up to this level, and it may learn what they are told there. Changes they make to files stay.";

/** Where an access from outside reaches, and what it may do there. */
export function LimitsFields({ value, onChange }: LimitsFieldsProps) {
  const isAlone = value.length === 1;
  // It is said once.
  const explained = value.find(({ level }) => level !== "read")?.key;
  return (
    <>
      {value.map((grant, index) => {
        const fields = (
          <GrantFields
            value={grant}
            isAlone={isAlone}
            isExplained={grant.key === explained}
            onChange={(next) => {
              onChange(value.with(index, next));
            }}
          />
        );
        return isAlone ? (
          <Fragment key={grant.key}>{fields}</Fragment>
        ) : (
          <div
            key={grant.key}
            role="group"
            aria-label={`Place ${index + 1}`}
            className="relative grid gap-4 rounded-xl border border-border/60 p-3"
          >
            {fields}
            <Button
              size="icon-xs"
              variant="ghost-muted"
              className="absolute end-1.5 top-1.5"
              aria-label={`Remove place ${index + 1}`}
              onClick={() => {
                onChange(value.toSpliced(index, 1));
              }}
            >
              <XIcon />
            </Button>
          </div>
        );
      })}
      <Button
        size="xs"
        variant="outline"
        className="h-7 justify-self-start"
        onClick={() => {
          onChange(withOneMore(value));
        }}
      >
        <PlusIcon />
        Add another place
      </Button>
    </>
  );
}

interface GrantFieldsProps {
  readonly value: GrantDraft;
  readonly onChange: (value: GrantDraft) => void;
}

function GrantFields({
  value,
  isAlone,
  isExplained,
  onChange,
}: GrantFieldsProps & { readonly isAlone: boolean; readonly isExplained: boolean }) {
  const zones = useZones();
  const made = useLevels();
  const levels = visibleLevels(made, useSettings());
  const chosen = levelNamed(made, value.level);
  const isHidden = !levels.some(({ id }) => id === chosen.id);

  const places = [
    { id: "Projects", name: "Some projects" },
    ...(zones.length > 1 || value.place === "Zones" ? [{ id: "Zones", name: "Zones" } as const] : []),
    { id: "Everywhere", name: isAlone ? "All projects" : "All other projects" },
  ] as const;
  return (
    <>
      <OneOf
        label="In"
        options={places}
        value={value.place}
        onChange={(place) => {
          onChange({ ...value, place });
        }}
      />
      {value.place === "Projects" && (
        <FieldGroup label="Projects" hint="Including the projects inside them.">
          <ProjectChips
            projectIds={value.projectIds}
            onChange={(projectIds) => {
              onChange({ ...value, projectIds });
            }}
          />
        </FieldGroup>
      )}
      {value.place === "Zones" && (
        <Chips
          label="Zones"
          options={zones}
          selected={value.zoneIds}
          onChange={(zoneIds) => {
            onChange({ ...value, zoneIds });
          }}
        />
      )}
      <OneOf
        label={isHidden ? `Permission level: ${chosen.name}` : "Permission level"}
        {...(isExplained ? { hint: WHAT_AGENTS_DO } : {})}
        options={levels.map(({ id, name }) => ({ id, name, mark: <LevelIcon level={id} /> }))}
        value={chosen.id}
        onChange={(level) => {
          onChange({ ...value, level });
        }}
      />
    </>
  );
}
