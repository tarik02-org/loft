import * as Effect from "effect/Effect";
import type { EngineInfo } from "@loft/domain/Engine";
import { contextsOf } from "@loft/domain/howModelsWork";
import { Effort, roomOf } from "@loft/domain/Model";
import type { Model } from "@loft/domain/Model";
import { Context } from "@loft/domain/ModelSettings";
import type { ModelSettings } from "@loft/domain/ModelSettings";
import { isMeant } from "@loft/domain/Restriction";
import type { Which } from "@loft/domain/Restriction";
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
  readonly onSave: (value: ModelSettings) => void;
  readonly onClose: () => void;
}

/** Asks how models work where nobody chooses. */
export function HowDialog({ title, which, models, engine, value, onSave, onClose }: HowDialogProps) {
  const [effort, setEffort] = useState<Effort | "">(value.effort ?? "");
  const [context, setContext] = useState(value.context === undefined ? "" : String(value.context));
  const [cache, setCache] = useState(value.cache === undefined ? "" : String(value.cache));
  const [subagentCache, setSubagentCache] = useState(
    value.subagentCache === undefined ? "" : String(value.subagentCache),
  );
  const [options, setOptions] = useState(engine === undefined ? {} : (value.options?.[engine.id] ?? {}));
  const run = models.filter((model) => model.engine === engine?.id);
  const lifetimes = lifetimesOf(which, run.length === 0 ? models : run);
  const fields = engine === undefined ? [] : fieldsOf(engine);
  return (
    <FormDialog
      title={title}
      description="Used unless you choose something else."
      onClose={onClose}
      onSubmit={() =>
        Effect.sync(() => {
          const others = Object.entries(value.options ?? {}).filter(([id]) => id !== engine?.id);
          const all =
            engine === undefined || Object.keys(options).length === 0
              ? others
              : [...others, [engine.id, options] as const];
          onSave({
            ...(effort === "" ? {} : { effort }),
            ...(context === "" ? {} : { context: Number(context) }),
            ...(cache === "" ? {} : { cache: Number(cache) }),
            ...(subagentCache === "" ? {} : { subagentCache: Number(subagentCache) }),
            ...(all.length === 0 ? {} : { options: Object.fromEntries(all) }),
          });
        })
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Labeled label="Reasoning">
          <Select
            value={effort}
            options={withSaidOne(
              effortsOf(which, run.length === 0 ? models : run).map((one) => [one, EFFORTS[one]] as const),
              effort === "" ? undefined : [effort, EFFORTS[effort]],
            )}
            onChange={setEffort}
          />
        </Labeled>
        <Labeled label="Context" hint="How much is used before the thread is compacted.">
          <Select
            value={context}
            options={withSaidOne(
              sizesOf(which, models),
              value.context === undefined ? undefined : [String(value.context), shortTokens(value.context)],
            )}
            onChange={setContext}
          />
        </Labeled>
        {(lifetimes.length > 0 || value.cache !== undefined || value.subagentCache !== undefined) && (
          <>
            <Labeled label="Cache">
              <Select
                value={cache}
                options={withSaidOne(
                  lifetimes,
                  value.cache === undefined ? undefined : [String(value.cache), lifetimeInWords(value.cache)],
                )}
                onChange={setCache}
              />
            </Labeled>
            <Labeled label="Subagent cache">
              <Select
                value={subagentCache}
                options={withSaidOne(
                  lifetimes,
                  value.subagentCache === undefined
                    ? undefined
                    : [String(value.subagentCache), lifetimeInWords(value.subagentCache)],
                )}
                onChange={setSubagentCache}
              />
            </Labeled>
          </>
        )}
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
    </FormDialog>
  );
}
