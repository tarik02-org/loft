import { EFFORTS, SPEEDS } from "@loft/client/models/efforts";
import { fieldsOf } from "@loft/client/models/engineOptions";
import { wayOptions } from "@loft/client/models/handoverWays";
import { firstOffered, modelFor, offeredBy } from "@loft/client/models/modelChoice";
import type { ModelChoice } from "@loft/client/models/modelChoice";
import { useHandoverWays } from "@loft/client/queries/handover";
import { useModels, useProfiles } from "@loft/client/queries/lists";
import { useEngines, useRemoveProfile, useSaveProfile } from "@loft/client/queries/models";
import { useSettingsFor } from "@loft/client/queries/together";
import type { EntityScope } from "@loft/domain/EntityScope";
import { speedFor } from "@loft/domain/Model";
import type { CompactAt, Profile, Setup } from "@loft/domain/Profile";
import {
  COMPACT_PERCENT,
  COMPACT_TOKENS,
  LONGEST_PURPOSE,
  MAX_STEPS,
  targetsOf,
  USUAL_PERCENT,
} from "@loft/domain/Profile";
import { allTokens } from "@loft/domain/usageWords";
import { enginesFor } from "@loft/domain/whoRuns";
import { Things } from "@loft/ui/Things";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, Labeled, text } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Select } from "@loft/ui/select";
import type { SelectOption } from "@loft/ui/select";
import * as Plural from "@loft/utils/Plural";
import * as Equal from "effect/Equal";
import { SlidersHorizontalIcon } from "lucide-react";
import { useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { thingsOf } from "#/components/frame/page.ts";
import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { targetSummary } from "#/components/models/targetSummary.ts";
import { EntityScopeField, useScopeLabel } from "#/components/settings/EntityScopeField.tsx";

import { FormerOptions, OptionsForm } from "./OptionsForm.tsx";
import { Targets } from "./Targets.tsx";

const compactLabel = (at: CompactAt | null): string =>
  at === null
    ? ""
    : at._tag === "Percent"
      ? `compacts at ${at.percent}%`
      : `compacts at ${allTokens(at.tokens)} tokens`;

/** Engines and models with how they work, by names. */
function Profiles() {
  const profiles = useProfiles();
  const scopeLabel = useScopeLabel();
  const models = useModels();
  const engines = useEngines();
  const remove = useRemoveProfile();
  return (
    <Things
      id={null}
      title="Profiles"
      description="One or more models and how they work, saved under a name."
      learnMore="You can choose a profile wherever you choose a model: for new threads, subagents, a project or one thread."
      empty="No profiles yet."
      things={profiles}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={(profile) => {
        const { engine, model, effort, speed, compactAt, maxSteps, options } = profile;
        const current = modelFor(models, model, engine);
        const shown = speedFor(current, speed);
        return [
          scopeLabel(profile),
          targetSummary(profile),
          current?.name ?? `${model} (not available)`,
          ...(effort === null ? [] : [EFFORTS[effort]]),
          ...(shown === "normal" ? [] : [SPEEDS[shown]]),
          // Before anybody has said which there are, none is turned off.
          engines.find(({ id }) => id === engine)?.name ?? (engines.length === 0 ? "" : `${engine} (turned off)`),
          compactLabel(compactAt),
          ...(maxSteps === null ? [] : [Plural.count(maxSteps, "step")]),
          ...(Object.keys(options).length === 0 ? [] : [Plural.count(Object.keys(options).length, "option")]),
        ]
          .filter((part) => part !== "")
          .join(" · ");
      }}
      warning={() => "Threads that use it keep their current settings. Settings that name it will have no effect."}
      dialog={(profile, onClose) => <ProfileDialog profile={profile} onClose={onClose} />}
      removes="Delete"
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
}

export const profilesPage: OwnPage = {
  name: "profiles",
  title: "Profiles",
  icon: SlidersHorizontalIcon,
  words:
    "model harness engine effort thinking speed fast ultrafast compact context steps options preset targets load balance failover fallback",
  Things: thingsOf(useProfiles, (profiles) =>
    profiles.map(({ id, name, model }) => ({ key: id, title: name, detail: model })),
  ),
  body: Profiles,
};

interface ProfileDialogProps {
  /** Without one, a new profile. */
  readonly profile?: Profile | undefined;
  readonly onClose: () => void;
}

type Way = CompactAt["_tag"] | "usual";
const WAYS: ReadonlyArray<SelectOption<Way>> = [
  ["usual", "Default"],
  ["Percent", "At a share of the context"],
  ["Tokens", "At a number of tokens"],
];

function ProfileDialog({ profile, onClose }: ProfileDialogProps) {
  const engines = useEngines();
  const save = useSaveProfile();
  const [scope, setScope] = useState<EntityScope>(() =>
    profile?.projectId !== undefined
      ? { projectId: profile.projectId }
      : profile?.zones === undefined
        ? {}
        : { zones: profile.zones },
  );
  const settings = useSettingsFor({ parentId: scope.projectId ?? null });
  const offered = offeredBy({ models: useModels(), profiles: [] }, settings);
  const { models } = offered;
  const [choice, setChoice] = useState<ModelChoice | undefined>(() =>
    profile === undefined
      ? firstOffered(offered, [models[0] && { model: models[0].id, effort: null }])
      : {
          model: profile.model,
          engine: profile.engine,
          effort: profile.effort,
          ...(profile.speed === undefined ? {} : { speed: profile.speed }),
        },
  );
  const [way, setWay] = useState<Way>(profile?.compactAt?._tag ?? "usual");
  const ways = useHandoverWays();
  const [handover, setHandover] = useState(profile?.handover ?? "");
  const [targets, setTargets] = useState(() => (profile === undefined ? [] : targetsOf(profile)));
  const [strategy, setStrategy] = useState(profile?.strategy ?? "failover");
  const others = useProfiles().filter(({ id }) => id !== profile?.id);
  const [options, setOptions] = useState<Setup["options"]>(profile?.options ?? {});

  const chosen = models.find(({ id }) => id === choice?.model);
  // One whose model is gone keeps its engine.
  const engineId =
    choice?.engine ?? (chosen === undefined ? profile?.engine : enginesFor(settings, models, chosen.id)[0]);
  const engine = engines.find(({ id }) => id === engineId);
  const fields = engine === undefined ? [] : fieldsOf(engine);

  const choose = (next: ModelChoice) => {
    if (next.engine !== engineId) {
      setOptions({});
    }
    setChoice(next);
    if (choice !== undefined && next.model !== choice.model) {
      setTargets(targets.map((target) => (target === next.model ? choice.model : target)));
    }
  };

  const pool = () => {
    if (targets.length === 0) {
      return {};
    }
    // A single fallback saved as next returns to the original model when it recovers.
    if (strategy === "failover" && profile?.next !== undefined && Equal.equals(targets, [profile.next])) {
      return { next: profile.next };
    }
    return { targets, strategy };
  };

  const compactAtIn = (form: FormData): CompactAt | null => {
    const count = Number(text(form, "compactAt"));
    switch (way) {
      case "usual":
        return null;
      case "Percent":
        return { _tag: way, percent: count };
      case "Tokens":
        return { _tag: way, tokens: count };
    }
  };
  const before = profile?.compactAt;

  return (
    <FormDialog
      title={profile?.name ?? "New profile"}
      {...(profile === undefined
        ? {}
        : { description: "Threads that use it pick up changes with their next message." })}
      onClose={onClose}
      onSubmit={(form) => {
        if (choice === undefined || typeof choice.model !== "string" || engineId === undefined) {
          throw new Error("Choose a model");
        }
        const steps = text(form, "maxSteps");
        const purpose = text(form, "purpose");
        return save.mutateAsync({
          ...scope,
          id: profile?.id,
          name: text(form, "name"),
          ...(purpose === "" ? {} : { purpose }),
          engine: engineId,
          model: choice.model,
          effort: choice.effort,
          ...(choice.speed === undefined ? {} : { speed: choice.speed }),
          compactAt: compactAtIn(form),
          maxSteps: steps === "" ? null : Number(steps),
          ...(handover === "" ? {} : { handover }),
          ...pool(),
          options,
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required defaultValue={profile?.name} placeholder="Careful" />
        <Field
          label="What it is for"
          hint="Agents read this when they choose a profile for another agent."
          name="purpose"
          maxLength={LONGEST_PURPOSE}
          defaultValue={profile?.purpose}
          placeholder="Hard problems, expensive"
        />
      </div>

      <EntityScopeField value={scope} onChange={setScope} />

      <Targets
        models={models}
        profiles={others}
        primary={typeof choice?.model === "string" ? choice.model : undefined}
        targets={targets}
        onChange={setTargets}
        strategy={strategy}
        onStrategy={setStrategy}
        onPromote={(model) => {
          const next = modelFor(models, model, engineId);
          if (next !== undefined) {
            const effort = choice?.effort;
            choose({
              model,
              engine: next.engine,
              effort: effort && next.efforts.includes(effort) ? effort : null,
              ...(choice?.speed === undefined ? {} : { speed: speedFor(next, choice.speed) }),
            });
          }
        }}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <ModelPicker
            models={models}
            settings={settings}
            contexts={false}
            value={choice}
            side="bottom"
            className="max-w-full border-border"
            onChange={choose}
          />
          {engine && (
            <span className="text-xs wrap-anywhere text-muted-foreground">
              {chosen && `${chosen.provider} · `}
              {engine.name}
            </span>
          )}
        </div>
      </Targets>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <Labeled
            label="Compact the thread"
            hint={
              way === "usual"
                ? `At ${USUAL_PERCENT}% of the context set in settings, or of the model's default.`
                : undefined
            }
          >
            <Select value={way} options={WAYS} onChange={setWay} />
          </Labeled>
          {way !== "usual" && (
            <div key={way} className="flex items-center gap-2 text-sm">
              <Input
                name="compactAt"
                type="number"
                required
                aria-label={way === "Percent" ? "Percent of the context" : "Tokens"}
                {...(way === "Percent" ? COMPACT_PERCENT : COMPACT_TOKENS)}
                defaultValue={
                  way === "Percent"
                    ? before?._tag === "Percent"
                      ? before.percent
                      : 80
                    : before?._tag === "Tokens"
                      ? before.tokens
                      : 100_000
                }
              />
              {way === "Percent" ? "%" : "tokens"}
            </div>
          )}
        </div>
        <Field
          label="Most steps per turn"
          hint="The turn ends after this many rounds of tool calls."
          name="maxSteps"
          type="number"
          {...MAX_STEPS}
          defaultValue={profile?.maxSteps ?? ""}
          placeholder="No limit"
        />
        <Labeled label="Handoff" hint="What it gets when it takes over a thread from another harness.">
          <Select
            value={handover}
            options={[["", "Default"], ...wayOptions(ways, profile?.handover)]}
            onChange={setHandover}
          />
        </Labeled>
      </div>
      {fields.length > 0 && (
        <fieldset className="grid gap-3 border-t border-border/60 pt-4">
          <legend className="sr-only">{engine?.name} options</legend>
          <p aria-hidden className="text-sm font-medium">
            {engine?.name} options
          </p>
          <OptionsForm fields={fields} value={options} onChange={setOptions} />
        </fieldset>
      )}
      {engine !== undefined && <FormerOptions fields={fields} value={options} onChange={setOptions} />}
    </FormDialog>
  );
}
