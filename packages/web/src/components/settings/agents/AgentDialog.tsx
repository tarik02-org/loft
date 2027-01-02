import { offeredBy } from "@loft/client/models/modelChoice";
import type { ModelChoice } from "@loft/client/models/modelChoice";
import { useSaveAgent } from "@loft/client/queries/agents";
import { useLevels, useModels, useProfiles, useSettings } from "@loft/client/queries/lists";
import { useSettingsFor } from "@loft/client/queries/together";
import { withOwn } from "@loft/client/settings/settingsFor";
import { LONGEST_DESCRIPTION, LONGEST_NAME } from "@loft/domain/Agent";
import type { Agent, AgentSettings, AgentUse } from "@loft/domain/Agent";
import type { EntityScope } from "@loft/domain/EntityScope";
import { levelNamed } from "@loft/domain/Level";
import { visibleLevels } from "@loft/domain/LevelList";
import type { LevelId } from "@loft/domain/LevelId";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { Chips, Field, FieldGroup, Labeled, text } from "@loft/ui/fields";
import { Fold } from "@loft/ui/Fold";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { Select } from "@loft/ui/select";
import { ChangedContext, PageAroundContext, SearchedContext } from "@loft/ui/settingsSearch";
import { Textarea } from "@loft/ui/textarea";
import * as Plural from "@loft/utils/Plural";
import { useState } from "react";
import type { ReactNode } from "react";

import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { EntityScopeField } from "#/components/settings/EntityScopeField.tsx";
import { EquipmentTable } from "#/components/settings/EquipmentTable.tsx";
import { switchedPlugins } from "#/components/settings/Plugins.tsx";
import { Switches } from "#/components/settings/SettingsFields.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

const PARTS = settingsParts({
  equipment: {
    title: "Equipment",
    description: "What it has from the start, and what it never has. What is off where it works stays off.",
  },
  plugins: { title: "Plugins", description: "Which ones have tools and instructions for it." },
});

const USES: ReadonlyArray<{ readonly id: AgentUse; readonly name: string }> = [
  { id: "thread", name: "Threads" },
  { id: "subagent", name: "Subagents" },
];

const NO_LIMIT = "";
const AROUND = { words: "", isPart: true };

const scopeOf = ({ projectId, zones }: EntityScope = {}): EntityScope =>
  projectId !== undefined ? { projectId } : zones === undefined ? {} : { zones };

const modelOf = ({ model, effort, speed }: AgentSettings): ModelChoice | undefined =>
  model === undefined ? undefined : { model, effort: effort ?? null, ...(speed === undefined ? {} : { speed }) };

interface AgentDialogProps {
  /** Without one, a new agent. */
  readonly agent?: Agent | undefined;
  readonly onClose: () => void;
}

export function AgentDialog({ agent, onClose }: AgentDialogProps) {
  const save = useSaveAgent();
  const levels = useLevels();
  const visible = visibleLevels(levels, useSettings());
  const { infos = [] } = usePlugins();
  const [scope, setScope] = useState(() => scopeOf(agent));
  const [uses, setUses] = useState<ReadonlyArray<AgentUse>>(agent?.uses ?? ["thread", "subagent"]);
  const before = agent?.settings ?? {};
  const [choice, setChoice] = useState(() => modelOf(before));
  const [level, setLevel] = useState(before.level);
  const [equipment, setEquipment] = useState(before.equipment ?? {});
  const [plugins, setPlugins] = useState(before.plugins ?? {});

  const inherited = useSettingsFor({ parentId: scope.projectId ?? null });
  const own = { equipment, plugins };
  const offered = offeredBy({ models: useModels(), profiles: useProfiles() }, inherited);
  const limits: ReadonlyArray<LevelId> = [
    ...visible.map(({ id }) => id),
    // One that is hidden since stays, until another is chosen.
    ...(level === undefined || visible.some(({ id }) => id === level) ? [] : [level]),
  ];
  const named = (id: LevelId) => levelNamed(levels, id).name;

  return (
    <FormDialog
      title={agent?.name ?? "New agent"}
      {...(agent === undefined
        ? {}
        : { description: "Threads that have it pick up changes with their next message, and a lower limit at once." })}
      onClose={onClose}
      onSubmit={(form) => {
        if (uses.length === 0) {
          throw new Error("Choose what it is for");
        }
        const description = text(form, "description");
        return save.mutateAsync({
          ...scope,
          id: agent?.id,
          name: text(form, "name"),
          ...(description === "" ? {} : { description }),
          uses,
          settings: withSaid<AgentSettings>(before, {
            instructions: text(form, "instructions"),
            model: choice?.model,
            effort: choice?.effort ?? undefined,
            speed: choice?.speed,
            level,
            equipment,
            plugins,
          }),
        });
      }}
    >
      <Field
        label="Name"
        name="name"
        required
        maxLength={LONGEST_NAME}
        defaultValue={agent?.name}
        placeholder="Reviewer"
      />
      <Field
        label="When to use it"
        hint="Other agents read this when they choose whom to give work to."
        name="description"
        maxLength={LONGEST_DESCRIPTION}
        defaultValue={agent?.description}
        placeholder="Reads changes and says what is wrong"
      />
      <Labeled label="Instructions" hint="Added to those of the place where it works.">
        <Textarea
          name="instructions"
          rows={6}
          defaultValue={before.instructions}
          placeholder="What it does, how it works, what it answers with"
        />
      </Labeled>
      <Chips label="Can be used for" options={USES} selected={uses} onChange={setUses} />
      <EntityScopeField value={scope} onChange={setScope} />

      <div className="grid gap-4 sm:grid-cols-2">
        <FieldGroup label="Model" hint="You can choose another one in any thread.">
          <div className="flex min-w-0 items-center gap-1">
            <ModelPicker
              {...offered}
              settings={inherited}
              placeholder="As usual there"
              agents={false}
              speeds
              side="bottom"
              className="max-w-full border-border"
              value={choice}
              onChange={setChoice}
            />
            {choice !== undefined && (
              <Button
                size="xs"
                variant="ghost-muted"
                onClick={() => {
                  setChoice(undefined);
                }}
              >
                Reset
              </Button>
            )}
          </div>
        </FieldGroup>
        <Labeled label="Permission level, at most" hint="Its threads can go less far, but never further.">
          <Select<LevelId | typeof NO_LIMIT>
            aria-label="Permission level, at most"
            value={level ?? NO_LIMIT}
            options={[
              [NO_LIMIT, "No limit of its own"],
              ...limits.map((id) => [id, named(id), <LevelIcon key={id} level={id} />] as const),
            ]}
            onChange={(next) => {
              setLevel(next === NO_LIMIT ? undefined : next);
            }}
          />
        </Labeled>
      </div>

      <Folded title="Equipment and plugins" count={Object.keys(equipment).length + Object.keys(plugins).length}>
        <EquipmentTable
          part={PARTS.equipment}
          isOfAgent
          place={{
            settings: { equipment },
            local: { equipment },
            inherited,
            there: withOwn(inherited, own),
            kind: "global",
            zoneId: undefined,
            change: (next) => {
              setEquipment(next.equipment ?? {});
            },
          }}
        />
        <Switches
          part={PARTS.plugins}
          things={switchedPlugins(infos, { plugins }, inherited).map(({ id, name, description }) => ({
            name: id,
            title: name,
            description,
          }))}
          own={plugins}
          inherited={inherited.plugins}
          usual
          onChange={setPlugins}
        />
      </Folded>
    </FormDialog>
  );
}

interface FoldedProps {
  readonly title: string;
  /** How much of it the agent says itself. */
  readonly count: number;
  readonly children: ReactNode;
}

/** As long as most agents need none of it. It is not searched with the settings around the dialog. */
function Folded({ title, count, children }: FoldedProps) {
  const [isOpen, setIsOpen] = useState(count > 0);
  return (
    <div className="border-t border-border/60 pt-3">
      <button
        type="button"
        aria-expanded={isOpen}
        className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-11"
        onClick={() => {
          setIsOpen(!isOpen);
        }}
      >
        {title}
        <span className="ms-auto text-xs font-normal text-muted-foreground">
          {count === 0 ? "As where it works" : `${Plural.count(count, "choice")} of its own`}
        </span>
        <FoldChevron isOpen={isOpen} className="size-4 shrink-0 text-muted-foreground" />
      </button>
      <Fold open={isOpen}>
        <ChangedContext value={false}>
          <SearchedContext value={undefined}>
            <PageAroundContext value={AROUND}>
              <div
                className="grid grid-cols-[minmax(0,1fr)] gap-5 pt-3"
                onKeyDown={(event) => {
                  // What is looked for in the list is no answer to the form.
                  if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
                    event.preventDefault();
                  }
                }}
              >
                {children}
              </div>
            </PageAroundContext>
          </SearchedContext>
        </ChangedContext>
      </Fold>
    </div>
  );
}
