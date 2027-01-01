import type { Answering } from "@loft/utils/answering";
import type { EngineId } from "@loft/domain/Engine";
import { Effort } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import type { Limit } from "@loft/domain/ModelSettings";
import { ANY_MODEL, modelNamed, restrictionInWords } from "@loft/domain/Restriction";
import type { Restriction, Which } from "@loft/domain/Restriction";
import type * as Settings from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { Things } from "@loft/ui/Things";
import { FormDialog } from "@loft/ui/dialogs";
import { Labeled, OneOf } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import type { SelectOptionGroup } from "@loft/ui/select";
import { sourceName } from "@loft/ui/settingsLayout";
import * as Equal from "effect/Equal";
import { useState } from "react";

import { effortsOf, sizesOf } from "#/components/settings/agents/HowDialog.tsx";
import { isLocal } from "#/components/settings/place.tsx";
import { WhichMark } from "#/components/settings/agents/WhichMark.tsx";
import { WhichModels } from "#/components/settings/agents/WhichModels.tsx";
import { familiesIn } from "@loft/client/settings/standing";
import { EFFORTS } from "@loft/client/models/efforts";
import { limitInWords } from "@loft/client/models/settingsWords";
import { shortTokens } from "@loft/domain/usageWords";
import { useEngines } from "@loft/client/queries/models";
import { useEngineNames } from "@loft/client/queries/engineNames";

/** What links to a restriction of a place have, by its place in the list. */
export const restrictionKey = (index: number) => `restriction ${index}`;

export const limitKey = (index: number) => `limit ${index}`;

/** Both kinds are one list for people: what may not be, and what may be at most. */
type Rule = Restriction | Limit;
const isLimit = (rule: Rule): rule is Limit => "most" in rule;
const isRestriction = (rule: Rule): rule is Restriction => !isLimit(rule);

interface Listed {
  readonly rule: Rule;
  /** Nothing for one of this place. */
  readonly source?: Settings.Source;
  readonly key: string;
}

/** Of one engine and one provider there is nothing to say. */
export const hasChoice = (engines: ReadonlyArray<unknown>, providers: ReadonlyArray<string>): boolean =>
  engines.length > 1 || providers.length > 1;

type Rules = Pick<Settings.Settings, "restrictions" | "limits">;

interface RestrictionsProps {
  readonly part: SettingsPart;
  readonly models: ReadonlyArray<Model>;
  readonly providers: ReadonlyArray<string>;
  readonly own: Rules;
  readonly inherited: Pick<Settings.Resolved, "restrictions" | "limits">;
  /** Answers once they are kept, or why they are not. */
  readonly onSave: (own: Rules) => Answering;
}

/** What may not be chosen for some models: by the places above, and then by this one. */
export function Restrictions({ part, models, providers, own, inherited, onSave }: RestrictionsProps) {
  const engine = useEngineNames();
  const { restrictions = [], limits = [] } = own;
  const things: ReadonlyArray<Listed> = [
    // The same policy may stand in several places above.
    ...[...inherited.restrictions, ...inherited.limits].flatMap(({ source, value }, layer) =>
      value.map((rule: Rule, index) => ({
        rule,
        source,
        key: `${layer} ${sourceName(source)} ${isLimit(rule) ? limitKey(index) : restrictionKey(index)}`,
      })),
    ),
    ...restrictions.map((rule, index) => ({ rule, key: restrictionKey(index) })),
    ...limits.map((rule, index) => ({ rule, key: limitKey(index) })),
  ];
  if (models.length === 0 && things.length === 0) {
    return null;
  }
  const names = { engine, model: modelNamed(models) };
  /** All of this place, with `next` in the place of `before`, or at the end, and once. */
  const saveWith = (next: Rule | undefined, before: Rule | undefined) => {
    const all: ReadonlyArray<Rule> = [...restrictions, ...limits];
    const others = all.filter((one) => next === undefined || !Equal.equals(one, next));
    const isThere = before !== undefined && all.some((one) => Equal.equals(one, before));
    const added = next === undefined ? [] : [next];
    const wanted = isThere
      ? all.flatMap((one) => (Equal.equals(one, before) ? added : others.includes(one) ? [one] : []))
      : [...others, ...added];
    return onSave({
      restrictions: wanted.filter(isRestriction),
      limits: wanted.filter(isLimit),
    });
  };
  return (
    <Things
      {...part}
      empty="No restrictions yet."
      things={things}
      keyOf={({ key }) => key}
      nameOf={({ rule }) => (isLimit(rule) ? limitInWords(rule, names) : restrictionInWords(rule, names))}
      detail={() => ""}
      markOf={({ rule }) => <WhichMark which={rule.models} models={models} />}
      from={({ source }) => source}
      isChanged={isLocal}
      opens={({ source }) => (source === undefined ? "change" : "nothing")}
      dialog={(listed, onClose) => (
        <RuleDialog
          rule={listed?.rule}
          models={models}
          providers={providers}
          onSave={(next) => saveWith(next, listed?.rule)}
          onClose={onClose}
        />
      )}
      isLasting={({ source }) => source !== undefined}
      warning={() => "These models will no longer be restricted by it."}
      onRemove={({ rule }) => saveWith(undefined, rule)}
    />
  );
}

type Kind = Restriction["rule"] | "effort" | "context";
const KINDS: ReadonlyArray<{ readonly id: Kind; readonly name: string }> = [
  { id: "only", name: "Only on" },
  { id: "never", name: "Never on" },
  { id: "effort", name: "Reasoning at most" },
  { id: "context", name: "Context at most" },
];
const kindOf = (rule: Rule): Kind => (isLimit(rule) ? ("effort" in rule.most ? "effort" : "context") : rule.rule);

type By = `engine ${string}` | `provider ${string}`;
const byOf = ({ by }: Restriction): By => ("engine" in by ? `engine ${by.engine}` : `provider ${by.provider}`);

interface RuleDialogProps {
  readonly rule: Rule | undefined;
  readonly models: ReadonlyArray<Model>;
  readonly providers: ReadonlyArray<string>;
  readonly onSave: (rule: Rule) => Answering;
  readonly onClose: () => void;
}

function RuleDialog({ rule, models, providers, onSave, onClose }: RuleDialogProps) {
  const engines = useEngines();
  const nameOf = useEngineNames();
  const restriction = rule === undefined || isLimit(rule) ? undefined : rule;
  const most = rule !== undefined && isLimit(rule) ? rule.most : undefined;
  const isChosen = hasChoice(engines, providers) || restriction !== undefined;
  const [which, setWhich] = useState<Which | undefined>(rule?.models ?? familiesIn(models)[0] ?? ANY_MODEL);
  const [kind, setKind] = useState<Kind>(rule === undefined ? (isChosen ? "only" : "effort") : kindOf(rule));
  const [chosen, setChosen] = useState<By | undefined>(restriction && byOf(restriction));
  const [effort, setEffort] = useState<Effort | undefined>(
    most !== undefined && "effort" in most ? most.effort : undefined,
  );
  const [context, setContext] = useState(most !== undefined && "context" in most ? String(most.context) : undefined);
  const said = restriction?.by;
  const engineIds = new Set<EngineId>([
    ...engines.map(({ id }) => id),
    ...(said !== undefined && "engine" in said ? [said.engine] : []),
  ]);
  const names = new Set([...providers, ...(said !== undefined && "provider" in said ? [said.provider] : [])]);
  const all = [
    ...[...engineIds].map((engine) => ({ key: `engine ${engine}` as const, name: nameOf(engine), by: { engine } })),
    ...[...names].map((provider) => ({ key: `provider ${provider}` as const, name: provider, by: { provider } })),
  ];
  const groupOf = (heading: string, of: "engine" | "provider"): ReadonlyArray<SelectOptionGroup<By>> => {
    const options = all.filter(({ by }) => of in by).map(({ key, name }) => [key, name] as const);
    // Of one alone there is nothing to say.
    return options.length > 1 || said !== undefined ? [{ heading, options }] : [];
  };
  // What the rule says already is there too, also where no model has it any more. Nothing else is taken that is not seen.
  const levels = Effort.literals.filter(
    (level) =>
      effortsOf(which ?? ANY_MODEL, models).includes(level) ||
      (most !== undefined && "effort" in most && most.effort === level),
  );
  const sizes = [
    ...new Set([
      ...sizesOf(which ?? ANY_MODEL, models).map(([id]) => id),
      ...(most !== undefined && "context" in most ? [String(most.context)] : []),
    ]),
  ].map((id) => [id, shortTokens(Number(id))] as const);
  /** What was entered, or why it is not enough. */
  const entered = (): Rule => {
    if (which === undefined) {
      throw new Error("Choose models");
    }
    switch (kind) {
      case "only":
      case "never": {
        const by = all.find(({ key }) => key === chosen)?.by;
        if (by === undefined) {
          throw new Error("Choose a harness or a provider");
        }
        return { models: which, rule: kind, by };
      }
      case "effort":
        if (effort === undefined || !levels.includes(effort)) {
          throw new Error("Choose a level");
        }
        return { models: which, most: { effort } };
      case "context":
        if (context === undefined || !sizes.some(([id]) => id === context)) {
          throw new Error("Choose a size");
        }
        return { models: which, most: { context: Number(context) } };
    }
  };
  return (
    <FormDialog
      title={rule === undefined ? "New restriction" : "Edit restriction"}
      onClose={onClose}
      onSubmit={() => onSave(entered())}
    >
      <WhichModels models={models} hasAll value={which} onChange={setWhich} />
      <OneOf
        label="Restriction"
        options={isChosen ? KINDS : KINDS.filter(({ id }) => id === "effort" || id === "context")}
        value={kind}
        onChange={setKind}
      />
      {(kind === "only" || kind === "never") && (
        <Labeled label="Harness or provider">
          <Select<By>
            value={chosen ?? null}
            options={[...groupOf("Harnesses", "engine"), ...groupOf("Providers", "provider")]}
            onChange={setChosen}
          />
        </Labeled>
      )}
      {kind === "effort" && (
        <OneOf
          label="Reasoning"
          options={levels.map((level) => ({ id: level, name: EFFORTS[level] }))}
          value={effort}
          onChange={setEffort}
        />
      )}
      {kind === "context" && (
        <OneOf
          label="Context"
          hint={sizes.length === 0 ? "The context window of these models is unknown." : undefined}
          options={sizes.map(([id, name]) => ({ id, name }))}
          value={context}
          onChange={setContext}
        />
      )}
    </FormDialog>
  );
}
