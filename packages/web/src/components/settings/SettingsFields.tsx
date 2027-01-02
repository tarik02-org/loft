import { roleTitle } from "@loft/client/projects/projectFacts";
import { useHandoverWays } from "@loft/client/queries/handover";
import { useModels, useProfiles } from "@loft/client/queries/lists";
import { AUTOMATIC } from "@loft/domain/Handover";
import { MACHINE_SPANS, USUAL } from "@loft/domain/Retention";
import { SubagentRole } from "@loft/domain/SubagentRole";
import type * as Settings from "@loft/domain/Settings";
import {
  PICKERS,
  defaultChoice,
  EVENT_WAKES_PER_HOUR,
  EVENT_WAKES_PER_MINUTE,
  SETTLE_DAYS,
  STARTED_AT_ONCE,
  USUALLY_STARTED_AT_ONCE,
  WAKES,
} from "@loft/domain/Settings";
import { changedBy, withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import type { ProjectId } from "@loft/domain/Project";
import { isIn } from "@loft/domain/Zones";
import { PlaceOptions } from "@loft/plugin/client/PlaceOptions";
import { useIsOff } from "@loft/plugin/kit/TurnedOff";
import { Select } from "@loft/ui/select";
import { useKeptField } from "@loft/ui/keptField";
import { NumberSetting } from "@loft/ui/NumberSetting";
import {
  fromOrReset,
  shownValue,
  Override,
  SectionSource,
  SettingsRow,
  SettingsSection,
  sourceName,
} from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";
import { Textarea } from "@loft/ui/textarea";
import { cn } from "@loft/ui/utils";

import { usePlaceSettings, useChoicesOnly } from "#/components/settings/place.tsx";
import { SettleWait } from "#/components/settings/SettleWait.tsx";
import { Looked } from "#/components/handover/Looked.tsx";
import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { LevelRow } from "#/components/levels/LevelRow.tsx";
import { UnansweredRow } from "#/components/permissions/UnansweredRow.tsx";
import { CommitFields } from "#/components/settings/KeyFields.tsx";
import { EquipmentTable } from "#/components/settings/EquipmentTable.tsx";
import { ConnectionChoices } from "#/components/settings/connections/ConnectionChoices.tsx";
import { allServices } from "#/components/connections/services.ts";
import { PlaceChoices } from "#/components/settings/PlaceChoices.tsx";
import { ImageModelRow } from "#/components/settings/agents/ImageModelRow.tsx";
import { ModelRow, wordsOf } from "#/components/settings/agents/ModelRow.tsx";
import { ModelRules } from "#/components/settings/agents/ModelRules.tsx";
import { RoleRow } from "#/components/settings/agents/RoleRow.tsx";
import { TaskModels } from "#/components/settings/agents/TaskModels.tsx";
import { useProviderNames } from "#/components/settings/providers/providerNames.ts";
import { useZonesOfProviders } from "#/components/settings/providers/zonesOfProviders.ts";
import { wayOptions } from "@loft/client/models/handoverWays";
import { offeredBy } from "@loft/client/models/modelChoice";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { SETTLE_AFTER_DAYS, SETTLE_AFTER_HOURS } from "@loft/domain/settling";

/** What can be said in general, of a zone and of a project. */
export const PLACE = settingsParts({
  instructions: {
    title: "Instructions",
    description: "What agents should know in every thread.",
    words: "system prompt custom AGENTS.md about you",
  },
  models: { title: "Models" },
  newThreads: {
    title: "New threads",
    description: "What they start with. You can change it in any thread.",
    words: "default model effort speed thinking profile",
  },
  subagents: {
    title: "Subagents",
    description: "What they use unless the agent chooses.",
    words: "default model",
  },
  quick: {
    title: roleTitle("quick"),
    words: "roles kinds of work model cheap fast search read",
  },
  hard: {
    title: roleTitle("hard"),
    words: "roles kinds of work model strong design debug",
  },
  review: {
    title: roleTitle("review"),
    description: "In a profile, targets of another vendor than the agent's own go first.",
    words: "roles kinds of work model reviewer another vendor",
  },
  images: {
    title: "What makes images",
    description: "Agents ask this model, whichever model they use themselves.",
    words: "image picture generate draw art generation photo",
  },
  handover: {
    title: "Handoff",
    description: "What a harness gets when it takes over a thread.",
    words: "handing over handover switch model engine record return summary brief automatic context",
  },
  level: {
    title: "Permission level",
    description: "What agents may do without asking.",
    words: "permissions access approve ask sandbox read only full autonomy",
  },
  threads: { title: "Threads" },
  settle: {
    title: "Settle automatically",
    description: "After this many days without activity. 0 means never.",
    words: "archive close done old inactive",
  },
  settleWhenDone: {
    title: "Settle when the work is done",
    description: "When all its pull requests are merged or closed, and nothing else happens there.",
    words: "archive close done finished automatically at once minute hour day custom never pr mr merge request outcome",
  },
  minuteWakes: {
    title: "Wake-ups per minute",
    description: "The most that events and other threads can cause.",
    words: "woken limit rate subscriptions agents messages throttle burst",
  },
  hourWakes: {
    title: "Wake-ups per hour",
    words: "woken limit rate subscriptions agents messages throttle",
  },
  startedAtOnce: {
    title: "Started work at once",
    description: "How many threads that one agent started can work together. Others wait for their turn.",
    words: "limit most parallel concurrent queue agents start projects threads running",
  },
  quiet: {
    title: "Muted",
    description: "No notifications from these threads.",
    words: "notifications quiet mute silence push",
  },
  templates: {
    title: "Sandboxes",
    description: "When they sleep, and when they are deleted. A template can have its own times.",
    words: "environments from templates retention sleep limits",
  },
  coolAfterMinutes: {
    title: "Go to sleep",
    description: "After this many minutes with nothing running. 0 means never.",
    words: "idle suspend timeout environment",
  },
  archiveAfterDays: {
    title: "Archive",
    description: "After this many days asleep. Only the folders named in the template are kept. 0 means never.",
    words: "retention environment",
  },
  deleteAfterDays: {
    title: "Delete",
    description: "After this many days in the archive, unless you keep the sandbox for good. 0 means never.",
    words: "retention remove environment",
  },
  longestRunHours: {
    title: "Longest command",
    description: "How many hours a running command can keep a sandbox awake.",
    words: "timeout environment",
  },
  atOnce: {
    title: "Sandboxes awake at once",
    description: "How many sandboxes from here can be awake together. The limits of their server hold as well.",
    words: "limit most parallel environments share",
  },
  providers: { title: "Providers", description: "Threads can use models from these.", words: "allow turn off models" },
  equipment: {
    title: "Equipment",
    description: "What agents can use here, and whether they have it from the start.",
    words: "tools mcp servers skills environments accounts on demand ask off level default",
  },
});

interface SettingsFieldsProps {
  readonly section?: "all" | "general" | "agents" | "environments" | "permissions";
  readonly projectIds?: ReadonlyArray<ProjectId>;
}

interface InstructionsProps {
  readonly kept: string;
  readonly label?: string;
  readonly placeholder?: string | undefined;
  readonly rows?: number;
  readonly onTell: (text: string) => Promise<unknown> | void;
}

/** Told once a person is done with them. What could not be saved stays in the field, and is told again as it is left. */
export function Instructions({
  kept,
  label = PLACE.instructions.title,
  placeholder = "Where things are, how to work, what not to do",
  rows = 5,
  onTell,
}: InstructionsProps) {
  const { field } = useKeptField({ name: label, value: kept, isKept: true, onTell });
  return <Textarea rows={rows} aria-label={label} placeholder={placeholder} {...field} />;
}

/** The two instruction fields share inheritance, search and enforcement. */
export function InstructionsSection({
  part,
  name,
  prefix,
  ...props
}: {
  readonly part: SettingsPart;
  readonly name: "instructions" | "approverInstructions";
  readonly prefix: string;
} & Pick<InstructionsProps, "placeholder" | "rows">) {
  const { local, kept, settings, inherited, changed } = usePlaceSettings();
  const above = inherited[name];
  const preset = above.findLast(({ source }) => source.kind === "preset")?.source;
  return (
    <SettingsSection
      {...part}
      plain
      isChanged={local[name] !== undefined}
      says={[settings[name] ?? ""]}
      action={preset && <SectionSource title={part.title} from={preset} />}
      {...(preset?.enforced || above.length === 0
        ? {}
        : {
            description: `${prefix} ${above.map(({ source }) => sourceName(source)).join(" and ")}.`,
            more: above.map(({ source, value }) => (
              <p key={sourceName(source)} className="whitespace-pre-wrap">
                <span className="font-medium">{sourceName(source)}</span>: {value}
              </p>
            )),
            moreLabel: "Show them",
          })}
    >
      <Override from={preset}>
        <Instructions
          {...props}
          label={part.title}
          kept={preset?.enforced ? above.map(({ value }) => value).join("\n\n") : (kept[name] ?? "")}
          onTell={(text) => changed(withSaid(settings, { [name]: text }))}
        />
      </Override>
    </SettingsSection>
  );
}

/** What one place says; every field shows what it gets where it says nothing. */
export function SettingsFields({ section = "all", projectIds }: SettingsFieldsProps) {
  const place = usePlaceSettings();
  const { settings: value, local, inherited, there, zoneId, change: onChange, changed: onSave, kind } = place;
  const hasRules = kind === "project";
  const choicesOnly = useChoicesOnly();
  const models = useModels();
  const profiles = useProfiles();
  const ways = useHandoverWays();
  const names = useProviderNames();
  const zonesOf = useZonesOfProviders();
  const isOff = useIsOff();
  const { contributed } = usePlugins();
  const offered = offeredBy({ models, profiles }, there);
  const change = (next: Saying<Settings.Settings>) => {
    onChange(withSaid(value, next));
  };

  /** The same for what is typed: it ends once that is kept. */
  const keep = (next: Saying<Settings.Settings>) => onSave(withSaid(value, next));

  const picker = (key: keyof typeof PICKERS) => {
    const keys = PICKERS[key];
    const here = keys.find((name) => local[name] !== undefined);
    return fromOrReset(here, inherited.pickerFrom[key], () => onChange(changedBy(value, { [keys[0]]: null })));
  };
  const usual = value.model ?? inherited.model?.value;
  const way = value.handover ?? inherited.handover?.value ?? AUTOMATIC;
  const defaults = (
    <>
      <InstructionsSection part={PLACE.instructions} name="instructions" prefix="Added to those from" />
      <SettingsSection {...PLACE.models}>
        <SettingsRow
          {...PLACE.newThreads}
          words={wordsOf(PLACE.newThreads, usual, offered)}
          {...picker("model")}
          control={
            <ModelPicker
              label="Model of new threads"
              placeholder="Last used"
              side="bottom"
              className={cn("border-border", value.model === undefined && "text-muted-foreground")}
              {...offered}
              agents={false}
              speeds
              value={usual === undefined ? undefined : defaultChoice(inherited, usual, value)}
              onChange={({ model, effort, speed }) => {
                change({
                  model,
                  effort: typeof model === "string" ? (effort ?? undefined) : undefined,
                  speed: typeof model === "string" ? (speed ?? "normal") : undefined,
                });
              }}
            />
          }
        />
        <ModelRow
          part={PLACE.subagents}
          placeholder="Same as the thread"
          said={local.subagentModel}
          above={inherited.subagentModel}
          offered={offered}
          onSay={(subagentModel) => {
            change({ subagentModel });
          }}
        />
        {SubagentRole.literals.map((role) => (
          <RoleRow
            key={role}
            part={PLACE[role]}
            role={role}
            said={local.roles?.[role]}
            above={inherited.roles[role]}
            offered={offered}
            onSay={(said) => change({ roles: withSaid(value.roles ?? {}, { [role]: said }) })}
            onTell={(said) => keep({ roles: withSaid(value.roles ?? {}, { [role]: said }) })}
          />
        ))}
        <ImageModelRow
          part={PLACE.images}
          said={local.imageModel}
          inherited={inherited}
          there={there}
          onSay={(imageModel) => {
            change({ imageModel });
          }}
        />
        <SettingsRow
          {...PLACE.handover}
          {...picker("handover")}
          control={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select
                aria-label="How threads are handed off"
                value={way}
                options={wayOptions(ways, way)}
                onChange={(handover) => {
                  change({ handover, handoverOptions: { [handover]: {} } });
                }}
              />
              <Looked way={way} plain={null}>
                {({ Options }) =>
                  Options && (
                    <Options
                      value={value.handoverOptions?.[way] ?? inherited.handoverOptions.get(way)?.value ?? {}}
                      models={offered.models}
                      isDisabled={false}
                      isSetting
                      onChange={(said) => {
                        change({ handover: way, handoverOptions: { [way]: said } });
                      }}
                    />
                  )
                }
              </Looked>
            </div>
          }
        />
      </SettingsSection>
      <PlaceChoices options={addedTo(contributed, PlaceOptions).map(({ thing }) => thing)} />
      {(hasRules || choicesOnly) && <ConnectionChoices services={allServices(contributed)} />}
      {hasRules && <TaskModels />}
      {hasRules && <ModelRules />}
    </>
  );
  const threads = (
    <SettingsSection {...PLACE.threads}>
      <NumberSetting
        isKept
        part={PLACE.settle}
        said={local.settleAfterDays}
        above={inherited.settleAfterDays}
        usual={SETTLE_AFTER_DAYS}
        {...SETTLE_DAYS}
        onSay={(settleAfterDays) => keep({ settleAfterDays })}
      />
      <SettingsRow
        {...PLACE.settleWhenDone}
        {...picker("settle")}
        control={
          <SettleWait
            title={PLACE.settleWhenDone.title}
            hours={
              (value.settleWhenDone ?? inherited.settleWhenDone?.value) === false
                ? undefined
                : (value.settleDoneAfterHours ?? inherited.settleDoneAfterHours?.value ?? SETTLE_AFTER_HOURS)
            }
            onChange={(hours) => change({ settleWhenDone: hours !== undefined, settleDoneAfterHours: hours })}
            onSave={(hours) => keep({ settleWhenDone: true, settleDoneAfterHours: hours })}
          />
        }
      />
      <NumberSetting
        isKept
        part={PLACE.minuteWakes}
        said={local.eventWakesPerMinute}
        above={inherited.eventWakesPerMinute}
        usual={EVENT_WAKES_PER_MINUTE}
        {...WAKES}
        onSay={(eventWakesPerMinute) => keep({ eventWakesPerMinute })}
      />
      <NumberSetting
        isKept
        part={PLACE.hourWakes}
        said={local.eventWakesPerHour}
        above={inherited.eventWakesPerHour}
        usual={EVENT_WAKES_PER_HOUR}
        {...WAKES}
        onSay={(eventWakesPerHour) => keep({ eventWakesPerHour })}
      />
      <NumberSetting
        isKept
        part={PLACE.startedAtOnce}
        said={local.startedAtOnce}
        above={inherited.startedAtOnce}
        usual={USUALLY_STARTED_AT_ONCE}
        {...STARTED_AT_ONCE}
        onSay={(startedAtOnce) => keep({ startedAtOnce })}
      />
      <SettingsRow
        {...PLACE.quiet}
        {...fromOrReset(local.isQuiet, inherited.isQuiet?.source, () => {
          change({ isQuiet: undefined });
        })}
        control={
          <Switch
            aria-label={PLACE.quiet.title}
            checked={value.isQuiet ?? inherited.isQuiet?.value ?? false}
            onCheckedChange={(on) => {
              change({ isQuiet: on });
            }}
          />
        }
      />
    </SettingsSection>
  );
  const tools = (
    <>
      <CommitFields projectIds={projectIds} />
      <Switches
        part={PLACE.providers}
        // One that is off is so everywhere: no place can say otherwise.
        // Nor of one that is not for the zone.
        things={names
          .filter((name) => !isOff(PROVIDERS, name) && (zoneId === undefined || isIn(zonesOf(name), zoneId)))
          .map((name) => ({ name }))}
        own={local.providers ?? {}}
        inherited={inherited.providers}
        usual
        onChange={(next) => {
          change({ providers: next });
        }}
      />
      <EquipmentTable part={PLACE.equipment} place={place} />
    </>
  );
  const times = (
    <EnvironmentTimes
      hasShare={kind !== "global"}
      share={place.share}
      own={local.machines ?? {}}
      inherited={inherited.machines}
      onChange={(machines) => keep({ machines })}
    />
  );
  const permissions = (
    <>
      {hasRules && (
        <SettingsSection id={null} title={PLACE.level.title}>
          <LevelRow
            part={PLACE.level}
            said={local.level}
            above={inherited.level}
            onSay={(level) => change({ level })}
          />
          <UnansweredRow
            said={local.unanswered}
            above={inherited.unanswered}
            onSay={(unanswered) => change({ unanswered })}
          />
        </SettingsSection>
      )}
    </>
  );
  switch (section) {
    case "agents":
      return (
        <>
          {defaults}
          {tools}
        </>
      );
    case "general":
      return threads;
    case "environments":
      return times;
    case "permissions":
      return permissions;
    case "all":
      return (
        <>
          {defaults}
          {threads}
          {tools}
          {times}
          {permissions}
        </>
      );
  }
}

const TIMES = ["coolAfterMinutes", "archiveAfterDays", "deleteAfterDays", "longestRunHours"] as const;

type Times = NonNullable<Settings.Settings["machines"]>;

interface EnvironmentTimesProps {
  /** Of everywhere, each server has limits of its own. */
  readonly hasShare: boolean;
  /** Shares of the places around it hold beside its own, and not in its place. Only a preset that is used here does. */
  readonly share: Settings.Said<number> | undefined;
  readonly own: Times;
  readonly inherited: Settings.Resolved["machines"];
  readonly onChange: (own: Times) => Promise<unknown> | void;
}

/** How long environments that Loft makes stay as they are. */
const EnvironmentTimes = ({ hasShare, share, own, inherited, onChange }: EnvironmentTimesProps) => {
  return (
    <SettingsSection {...PLACE.templates}>
      {TIMES.map((key) => (
        <NumberSetting
          isKept
          key={key}
          part={PLACE[key]}
          said={own[key]}
          above={inherited.get(key)}
          usual={USUAL[key]}
          {...MACHINE_SPANS[key]}
          onSay={(value) => onChange(withSaid(own, { [key]: value }))}
        />
      ))}
      {hasShare && (
        <NumberSetting
          isKept
          part={PLACE.atOnce}
          said={own.atOnce}
          above={share}
          placeholder="Any"
          {...MACHINE_SPANS.atOnce}
          onSay={(atOnce) => onChange(withSaid(own, { atOnce }))}
        />
      )}
    </SettingsSection>
  );
};

interface SwitchesProps {
  readonly part: SettingsPart;
  /** `title` is what people call it, where that is not its name, and `row` what links to it have. */
  readonly things: ReadonlyArray<{
    readonly name: string;
    readonly title?: string;
    readonly description?: string;
    readonly row?: string;
  }>;
  readonly own: Readonly<Record<string, boolean>>;
  readonly inherited: ReadonlyMap<string, Settings.Said<boolean>>;
  /** What it is for a thing that no place speaks of. */
  readonly usual: boolean;
  readonly onChange: (own: Readonly<Record<string, boolean>>) => void;
}

/** Things that are turned on and off, each by its name. */
export function Switches({ part, things, own, inherited, usual, onChange }: SwitchesProps) {
  if (things.length === 0) {
    return null;
  }
  const saidOf = new Map(Object.entries(own));
  return (
    <SettingsSection {...part}>
      {things.map(({ name, title = name, row = null, ...about }) => {
        const above = inherited.get(name);
        const said = saidOf.get(name);
        return (
          <SettingsRow
            key={name}
            id={row}
            title={title}
            {...about}
            {...fromOrReset(said, above?.source, () => {
              onChange(withSaid(own, { [name]: undefined }));
            })}
            control={
              <Switch
                aria-label={title}
                checked={shownValue(said, above) ?? usual}
                onCheckedChange={(on) => {
                  onChange({ ...own, [name]: on });
                }}
              />
            }
          />
        );
      })}
    </SettingsSection>
  );
}
