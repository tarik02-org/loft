import * as Effect from "effect/Effect";
import type { EngineInfo } from "@loft/domain/Engine";
import { contextsOf } from "@loft/domain/howModelsWork";
import { Effort, roomOf } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { Context } from "@loft/domain/ModelSettings";
import type { ModelSettings } from "@loft/domain/ModelSettings";
import { isMeant } from "@loft/domain/Restriction";
import type { Which } from "@loft/domain/Restriction";
import { changedModel, changeOfModel, withSaid } from "@loft/domain/SettingsChange";
import type { ModelChange, Saying } from "@loft/domain/SettingsChange";
import { FormDialog } from "@loft/ui/dialogs";
import { Labeled } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { fieldsOf } from "@loft/client/models/engineOptions";
import { OptionsForm } from "#/components/settings/profiles/OptionsForm.tsx";
import { EFFORTS } from "@loft/client/models/efforts";
import { lifetimeInWords } from "@loft/client/models/lifetimes";
import { shortTokens } from "@loft/domain/usageWords";

/** The levels that some of these models have. */
export const effortsOf = (which: Which, models: ReadonlyArray<Model>): ReadonlyArray<Effort> => {
  const had = new Set(models.filter((model) => isMeant(which, model)).flatMap(({ efforts }) => efforts));
  return Effort.literals.filter((level) => had.has(level));
};

/** Of a small model all may be less than can be said. */
const canBeSaid = Schema.is(Context);

/** The sizes that some of them can have, with a word at that which is all of each. */
export const sizesOf = (which: Which, models: ReadonlyArray<Model>): ReadonlyArray<readonly [string, string]> => {
  const facts = models.flatMap((model) => (isMeant(which, model) ? [model.facts] : []));
  const rooms = facts.map(roomOf).filter((room) => room !== null);
  const all = Math.max(0, ...rooms);
  return [...new Set(facts.flatMap((one) => contextsOf(one, undefined)))]
    .filter(canBeSaid)
    .toSorted((one, other) => one - other)
    .map((size) => [String(size), size === all ? `All, ${shortTokens(size)}` : shortTokens(size)]);
};

/** For how long the providers of some of them can keep a conversation. */
const lifetimesOf = (which: Which, models: ReadonlyArray<Model>): ReadonlyArray<readonly [string, string]> =>
  [...new Set(models.flatMap((model) => (isMeant(which, model) ? (model.lifetimes ?? []) : [])))]
    .toSorted((one, other) => one - other)
    .map((minutes) => [String(minutes), lifetimeInWords(minutes)]);

/** With what is said already, also where no model has it any more. */
const withSaidOne = <Value extends string>(
  options: ReadonlyArray<readonly [Value, string]>,
  said: readonly [Value, string] | undefined,
): ReadonlyArray<readonly [Value | "", string]> => [
  ["", "Default"],
  ...options,
  ...(said === undefined || options.some(([id]) => id === said[0]) ? [] : [said]),
];

interface HowDialogProps {
  /** Of which models, in words. */
  readonly title: string;
  readonly which: Which;
  readonly models: ReadonlyArray<Model>;
  /** What runs them, if that is known: its options can be said here too. */
  readonly engine: EngineInfo | undefined;
  readonly value: ModelSettings;
  readonly enforced: ModelSettings | undefined;
  readonly onSave: (value: ModelSettings) => void;
  readonly onClose: () => void;
}

const NOT_ENFORCED: ModelSettings = {};

/** Asks how models work where nobody chooses. */
export function HowDialog({
  title,
  which,
  models,
  engine,
  value,
  enforced = NOT_ENFORCED,
  onSave,
  onClose,
}: HowDialogProps) {
  const [edits, setEdits] = useState<ModelChange>({});
  const draft = changedModel(value, edits);
  const edit = (next: Saying<ModelSettings>) => setEdits(changeOfModel(value, withSaid(draft, next)));

  const { effort = "", context, cache, subagentCache } = { ...draft, ...enforced };
  const run = models.filter((model) => model.engine === engine?.id);
  const lifetimes = lifetimesOf(which, run.length === 0 ? models : run);
  const fields = engine === undefined ? [] : fieldsOf(engine);

  return (
    <FormDialog
      title={title}
      description="Used unless you choose something else."
      onClose={onClose}
      onSubmit={() => Effect.sync(() => onSave(draft))}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Labeled label="Reasoning">
          <Select
            disabled={enforced.effort !== undefined}
            value={effort}
            options={withSaidOne(
              effortsOf(which, run.length === 0 ? models : run).map((one) => [one, EFFORTS[one]] as const),
              effort === "" ? undefined : [effort, EFFORTS[effort]],
            )}
            onChange={(next) => edit({ effort: next === "" ? undefined : next })}
          />
        </Labeled>
        <Labeled label="Context" hint="How much is used before the thread is compacted.">
          <Select
            disabled={enforced.context !== undefined}
            value={String(context ?? "")}
            options={withSaidOne(
              sizesOf(which, models),
              context === undefined ? undefined : [String(context), shortTokens(context)],
            )}
            onChange={(next) => edit({ context: next === "" ? undefined : Number(next) })}
          />
        </Labeled>
        {(lifetimes.length > 0 || cache !== undefined || subagentCache !== undefined) && (
          <>
            <Labeled label="Cache">
              <Select
                disabled={enforced.cache !== undefined}
                value={String(cache ?? "")}
                options={withSaidOne(
                  lifetimes,
                  cache === undefined ? undefined : [String(cache), lifetimeInWords(cache)],
                )}
                onChange={(next) => edit({ cache: next === "" ? undefined : Number(next) })}
              />
            </Labeled>
            <Labeled label="Subagent cache">
              <Select
                disabled={enforced.subagentCache !== undefined}
                value={String(subagentCache ?? "")}
                options={withSaidOne(
                  lifetimes,
                  subagentCache === undefined ? undefined : [String(subagentCache), lifetimeInWords(subagentCache)],
                )}
                onChange={(next) => edit({ subagentCache: next === "" ? undefined : Number(next) })}
              />
            </Labeled>
          </>
        )}
      </div>
      {engine !== undefined && fields.length > 0 && (
        <fieldset className="grid gap-3 border-t border-border/60 pt-4">
          <legend className="sr-only">{engine.name} options</legend>
          <p aria-hidden className="text-sm font-medium">
            {engine.name} options
          </p>
          <OptionsForm
            fields={fields}
            value={draft.options?.[engine.id] ?? {}}
            enforced={enforced.options?.[engine.id]}
            onChange={(options) => {
              edit({ options: withSaid(draft.options ?? {}, { [engine.id]: options }) });
            }}
          />
        </fieldset>
      )}
    </FormDialog>
  );
}
