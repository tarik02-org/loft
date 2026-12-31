import type { Model } from "@loft/domain/Model";
import { ANY_MODEL, modelNamed, whichInWords, whichOf } from "@loft/domain/Restriction";
import type { Which } from "@loft/domain/Restriction";
import { FieldGroup, OneOf } from "@loft/ui/fields";
import { useState } from "react";

import { ModelPicker } from "#/components/models/ModelPicker.tsx";
import { familiesIn } from "@loft/client/settings/standing";

const ONE = "one";
/** What a word for several models is called; `ONE` and models have their own field. */
const NO_NAMES = { model: (id: string) => id };

interface WhichModelsProps {
  readonly models: ReadonlyArray<Model>;
  /** Whether all of them can be meant. */
  readonly hasAll: boolean;
  /** Nothing until one is chosen. */
  readonly value: Which | undefined;
  readonly onChange: (which: Which | undefined) => void;
}

/** Asks for a family of models, or one of them. */
export function WhichModels({ models, hasAll, value, onChange }: WhichModelsProps) {
  const chosen = models.find((one) => one.id === value || whichOf(one) === value);
  const [isOne, setIsOne] = useState(value === undefined || value.includes("/"));
  return (
    <>
      <OneOf
        label="Models"
        options={[
          ...(hasAll ? [{ id: ANY_MODEL, name: whichInWords(ANY_MODEL, NO_NAMES) }] : []),
          ...familiesIn(models).map((family) => ({ id: family, name: `All ${family}` })),
          { id: ONE, name: "One model" },
        ]}
        value={isOne ? ONE : value}
        onChange={(next) => {
          setIsOne(next === ONE);
          onChange(next === ONE ? undefined : next);
        }}
      />
      {isOne && (
        <FieldGroup label="Which one">
          <div>
            <ModelPicker
              models={models}
              value={chosen === undefined ? undefined : { model: chosen.id, effort: null }}
              {...(value === undefined ? {} : { placeholder: modelNamed(models)(value) })}
              side="bottom"
              efforts={false}
              agents={false}
              className="border-border"
              onChange={({ model }) => {
                const one = models.find(({ id }) => id === model);
                onChange(one && whichOf(one));
              }}
            />
          </div>
        </FieldGroup>
      )}
    </>
  );
}
