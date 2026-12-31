import { useHandoverWays } from "@loft/client/queries/handover";
import { useModels, useProfiles } from "@loft/client/queries/lists";
import { withOwn } from "@loft/client/settings/settingsFor";
import { AUTOMATIC } from "@loft/domain/Handover";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import { MACHINE_SPANS, USUAL } from "@loft/domain/Retention";
import type * as Settings from "@loft/domain/Settings";
import {
  EVENT_WAKES_PER_HOUR,
  EVENT_WAKES_PER_MINUTE,
  SETTLE_DAYS,
  SETTLE_DONE_HOURS,
  STARTED_AT_ONCE,
  USUALLY_STARTED_AT_ONCE,
  WAKES,
} from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import type { Saying } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { PROVIDERS } from "@loft/domain/TurnedOff";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import { PlaceOptions } from "@loft/plugin/client/PlaceOptions";
import { useIsOff } from "@loft/plugin/kit/TurnedOff";
import { Select } from "@loft/ui/select";
import type { SelectOption } from "@loft/ui/select";
import { useKeptField } from "@loft/ui/keptField";
import { NumberSetting } from "@loft/ui/NumberSetting";
import { fromOrReset, SettingsRow, SettingsSection, sourceName } from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";
import { Textarea } from "@loft/ui/textarea";
import { cn } from "@loft/ui/utils";

import { Looked } from "#/components/handover/Looked.tsx";
import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { LevelRow } from "#/components/levels/LevelRow.tsx";
import { UnansweredRow } from "#/components/permissions/UnansweredRow.tsx";
import { CommitFields } from "#/components/settings/KeyFields.tsx";
import { EquipmentTable, HERE } from "#/components/settings/EquipmentTable.tsx";
import { ConnectionChoices } from "#/components/settings/connections/ConnectionChoices.tsx";
import { allServices } from "#/components/settings/connections/services.ts";
import { PlaceChoices } from "#/components/settings/PlaceChoices.tsx";
import { ImageModelRow } from "#/components/settings/agents/ImageModelRow.tsx";
import { ModelRow, wordsOf } from "#/components/settings/agents/ModelRow.tsx";
import { ModelRules } from "#/components/settings/agents/ModelRules.tsx";
import { TaskModels } from "#/components/settings/agents/TaskModels.tsx";
import { useProviderNames } from "#/components/settings/providers/providerNames.ts";
import { useZonesOfProviders } from "#/components/settings/providers/zonesOfProviders.ts";
import { wayOptions } from "@loft/client/models/handoverWays";
import { offeredBy } from "@loft/client/models/modelChoice";
import { addedTo } from "@loft/plugin/host/contributed";
import { usePlugins } from "#/plugins/plugins.ts";
import { SETTLE_AFTER_DAYS, SETTLE_AFTER_HOURS } from "@loft/domain/settling";

/** When a project settles whose work is done, by the hours after that. */
const SETTLES: ReadonlyArray<SelectOption> = [
  ["0", "At once"],
  ["1", "After an hour"],
  ["24", "After a day"],
  ["never", "Never"],
];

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
    words: "default model effort thinking profile",
  },
  subagents: {
    title: "Subagents",
    description: "What they use unless the agent chooses.",
    words: "default model",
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
    words: "archive close done finished automatically at once hour day never pr mr merge request outcome",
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
    title: "Awake at once",
    description: "The most sandboxes that can be awake together.",
    words: "limit most parallel environments",
  },
  providers: { title: "Providers", description: "Threads can use models from these.", words: "allow turn off models" },
  plugins: {
    title: "Plugins",
    description: "Agents get tools and instructions from these.",
    words: "extensions turn off tools context",
  },
  equipment: {
    title: "Equipment",
    description: "What agents can use here, and whether they have it from the start.",
    words: "tools mcp servers skills environments accounts on demand ask off level default",
  },
});

/** What links to the switch of a plugin have. */
export const pluginKey = (id: PluginId) => `plugin ${id}`;
/** The plugins that a place has a switch for. */
export const switchedPlugins = (
  infos: ReadonlyArray<PluginInfo>,
  { plugins = {} }: Settings.Settings,
  inherited: Pick<Settings.Resolved, "plugins">,
): ReadonlyArray<PluginInfo> =>
  infos.filter(
    // Also one that does not run, as long as somebody says something of it.
    ({ id, isByPlace }) => isByPlace || plugins[id] !== undefined || inherited.plugins.has(id),
  );

interface SettingsFieldsProps {
  readonly section?: "all" | "general" | "agents" | "environments" | "permissions";
  readonly value: Settings.Settings;
  /** What the server has of it, where `value` is shown before that. */
  readonly kept?: Settings.Settings;
  /** What the places above this one say. */
  readonly inherited: Settings.Resolved;
  /** The zone that the place is, or is in; none if it is for all. */
  readonly zoneId?: ZoneId | undefined;
  /** A project and those above it, where it is the settings of one. */
  readonly projectIds?: ReadonlyArray<ProjectId>;
  /** Whether each change is kept at once, and not with a form. */
  readonly isKept?: boolean;
  /** Those of models, of what agents may do, and of what is connected. Not where they are on pages beside this. */
  readonly hasRules?: boolean;
  readonly onChange: (value: Settings.Settings) => void;
  /** The same, where each change is kept at once, and answers when it is, or why it is not. */
  readonly onSave?: ((value: Settings.Settings) => Promise<unknown>) | undefined;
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

/** What one place says; every field shows what it gets where it says nothing. */
export function SettingsFields({
  value,
  kept = value,
  inherited,
  zoneId,
  projectIds,
  isKept = false,
  hasRules = true,
  section = "all",
  onChange,
  onSave,
}: SettingsFieldsProps) {
  const models = useModels();
  const profiles = useProfiles();
  const ways = useHandoverWays();
  const names = useProviderNames();
  const zonesOf = useZonesOfProviders();
  const isOff = useIsOff();
  const own = value.providers ?? {};
  const { infos = [], contributed } = usePlugins();
  const ownPlugins: Readonly<Record<string, boolean>> = value.plugins ?? {};
  const plugins = switchedPlugins(infos, value, inherited).map(({ id, name, description }) => ({
    name: id,
    title: name,
    description,
    row: pluginKey(id),
  }));
  const offered = offeredBy({ models, profiles }, withOwn(inherited, value));
  const change = (next: Saying<Settings.Settings>) => {
    onChange(withSaid(value, next));
  };

  /** The same for what is typed: it ends once that is kept. */
  const keep = (next: Saying<Settings.Settings>): Promise<unknown> | void =>
    onSave === undefined ? change(next) : onSave(withSaid(value, next));

  const ofPlugins = {
    zoneId,
    own: value.pluginOptions ?? {},
    inherited: inherited.pluginOptions,
    onChange: (pluginOptions: Settings.Settings["pluginOptions"]) => {
      change({ pluginOptions });
    },
  };

  const { model, effort } = value;
  const usual = model ?? inherited.model?.value;
  const way = value.handover ?? inherited.handover?.value ?? AUTOMATIC;
  const defaults = (
    <>
      <SettingsSection
        {...PLACE.instructions}
        says={[value.instructions ?? ""]}
        plain
        {...(inherited.instructions.length === 0
          ? {}
          : {
              description: `Added to those from ${inherited.instructions.map(({ source }) => sourceName(source)).join(" and ")}.`,
              more: inherited.instructions.map(({ source, value: text }) => (
                <p key={sourceName(source)} className="whitespace-pre-wrap">
                  <span className="font-medium">{sourceName(source)}</span>: {text}
                </p>
              )),
              moreLabel: "Show them",
            })}
      >
        <Instructions kept={kept.instructions ?? ""} onTell={(instructions) => keep({ instructions })} />
      </SettingsSection>
      <SettingsSection {...PLACE.models}>
        <SettingsRow
          {...PLACE.newThreads}
          words={wordsOf(PLACE.newThreads, usual, offered)}
          {...fromOrReset(model, inherited.model?.source, () => {
            change({ model: undefined, effort: undefined });
          })}
          control={
            <ModelPicker
              label="Model of new threads"
              placeholder="Last used"
              side="bottom"
              className={cn("border-border", model === undefined && "text-muted-foreground")}
              {...offered}
              agents={false}
              value={
                usual === undefined
                  ? undefined
                  : {
                      model: usual,
                      effort: typeof usual === "string" ? (effort ?? inherited.effort?.value ?? null) : null,
                    }
              }
              onChange={(choice) => {
                change({ model: choice.model, effort: choice.effort ?? undefined });
              }}
            />
          }
        />
        <ModelRow
          part={PLACE.subagents}
          placeholder="Same as the thread"
          said={value.subagentModel}
          above={inherited.subagentModel}
          offered={offered}
          onSay={(subagentModel) => {
            change({ subagentModel });
          }}
        />
        <ImageModelRow
          part={PLACE.images}
          said={value.imageModel}
          inherited={inherited}
          there={withOwn(inherited, value)}
          onSay={(imageModel) => {
            change({ imageModel });
          }}
        />
        <SettingsRow
          {...PLACE.handover}
          from={value.handover === undefined ? inherited.handover?.source : undefined}
          onReset={
            value.handover === undefined && value.handoverOptions?.[way] === undefined
              ? undefined
              : () => {
                  change({
                    handover: undefined,
                    handoverOptions: withSaid(value.handoverOptions ?? {}, { [way]: undefined }),
                  });
                }
          }
          control={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Select
                aria-label="How threads are handed off"
                value={way}
                options={wayOptions(ways, way)}
                onChange={(handover) => {
                  change({ handover });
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
                        change({ handoverOptions: { ...value.handoverOptions, [way]: said } });
                      }}
                    />
                  )
                }
              </Looked>
            </div>
          }
        />
      </SettingsSection>
      <PlaceChoices options={addedTo(contributed, PlaceOptions).map(({ thing }) => thing)} {...ofPlugins} />
      {hasRules && <ConnectionChoices services={allServices(contributed)} {...ofPlugins} />}
      {hasRules && <TaskModels value={value} inherited={inherited} onChange={onChange} />}
      {hasRules && <ModelRules value={value} inherited={inherited} onChange={onChange} onSave={onSave} />}
    </>
  );
  const threads = (
    <SettingsSection {...PLACE.threads}>
      <NumberSetting
        isKept={isKept}
        part={PLACE.settle}
        said={value.settleAfterDays}
        above={inherited.settleAfterDays}
        usual={SETTLE_AFTER_DAYS}
        {...SETTLE_DAYS}
        onSay={(settleAfterDays) => keep({ settleAfterDays })}
      />
      <SettingsRow
        {...PLACE.settleWhenDone}
        {...fromOrReset(
          value.settleWhenDone ?? value.settleDoneAfterHours,
          (inherited.settleWhenDone ?? inherited.settleDoneAfterHours)?.source,
          () => {
            change({ settleWhenDone: undefined, settleDoneAfterHours: undefined });
          },
        )}
        control={
          <Select
            aria-label={PLACE.settleWhenDone.title}
            value={
              (value.settleWhenDone ?? inherited.settleWhenDone?.value) === false
                ? "never"
                : String(value.settleDoneAfterHours ?? inherited.settleDoneAfterHours?.value ?? SETTLE_AFTER_HOURS)
            }
            options={SETTLES}
            onChange={(chosen) => {
              const hours = SETTLE_DONE_HOURS.find((one) => String(one) === chosen);
              change({ settleWhenDone: hours !== undefined, settleDoneAfterHours: hours });
            }}
          />
        }
      />
      <NumberSetting
        isKept={isKept}
        part={PLACE.minuteWakes}
        said={value.eventWakesPerMinute}
        above={inherited.eventWakesPerMinute}
        usual={EVENT_WAKES_PER_MINUTE}
        {...WAKES}
        onSay={(eventWakesPerMinute) => keep({ eventWakesPerMinute })}
      />
      <NumberSetting
        isKept={isKept}
        part={PLACE.hourWakes}
        said={value.eventWakesPerHour}
        above={inherited.eventWakesPerHour}
        usual={EVENT_WAKES_PER_HOUR}
        {...WAKES}
        onSay={(eventWakesPerHour) => keep({ eventWakesPerHour })}
      />
      <NumberSetting
        isKept={isKept}
        part={PLACE.startedAtOnce}
        said={value.startedAtOnce}
        above={inherited.startedAtOnce}
        usual={USUALLY_STARTED_AT_ONCE}
        {...STARTED_AT_ONCE}
        onSay={(startedAtOnce) => keep({ startedAtOnce })}
      />
      <SettingsRow
        {...PLACE.quiet}
        {...fromOrReset(value.isQuiet, inherited.isQuiet?.source, () => {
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
      <CommitFields
        value={value}
        inherited={inherited}
        zoneId={zoneId}
        projectIds={projectIds}
        onChange={onSave ?? onChange}
      />
      <Switches
        part={PLACE.providers}
        // One that is off is so everywhere: no place can say otherwise.
        // Nor of one that is not for the zone.
        things={names
          .filter((name) => !isOff(PROVIDERS, name) && (zoneId === undefined || isIn(zonesOf(name), zoneId)))
          .map((name) => ({ name }))}
        own={own}
        inherited={inherited.providers}
        usual
        onChange={(next) => {
          change({ providers: next });
        }}
      />
      <Switches
        part={PLACE.plugins}
        things={plugins}
        own={ownPlugins}
        inherited={inherited.plugins}
        usual
        onChange={(next) => {
          change({ plugins: next });
        }}
      />
      <EquipmentTable
        part={PLACE.equipment}
        own={value.equipment ?? {}}
        mains={value.mains ?? {}}
        inherited={inherited}
        plugins={
          new Map([
            ...inherited.plugins,
            ...Object.entries(ownPlugins).map(([id, isOn]) => [id, { source: HERE, value: isOn }] as const),
          ])
        }
        zoneId={zoneId}
        isKept={isKept}
        onChange={change}
      />
    </>
  );
  const times = (
    <EnvironmentTimes
      isKept={isKept}
      own={value.machines ?? {}}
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
            said={value.level}
            above={inherited.level}
            onSay={(level) => change({ level })}
          />
          <UnansweredRow
            said={value.unanswered}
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

const TIMES = ["coolAfterMinutes", "archiveAfterDays", "deleteAfterDays", "longestRunHours", "atOnce"] as const;

type Times = NonNullable<Settings.Settings["machines"]>;

interface EnvironmentTimesProps {
  readonly isKept: boolean;
  readonly own: Times;
  readonly inherited: Settings.Resolved["machines"];
  readonly onChange: (own: Times) => Promise<unknown> | void;
}

/** How long environments that Loft makes stay as they are. */
const EnvironmentTimes = ({ isKept, own, inherited, onChange }: EnvironmentTimesProps) => (
  <SettingsSection {...PLACE.templates}>
    {TIMES.map((key) => (
      <NumberSetting
        isKept={isKept}
        key={key}
        part={PLACE[key]}
        said={own[key]}
        above={inherited.get(key)}
        usual={USUAL[key]}
        {...MACHINE_SPANS[key]}
        onSay={(value) => onChange(withSaid(own, { [key]: value }))}
      />
    ))}
  </SettingsSection>
);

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
function Switches({ part, things, own, inherited, usual, onChange }: SwitchesProps) {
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
                checked={said ?? above?.value ?? usual}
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
