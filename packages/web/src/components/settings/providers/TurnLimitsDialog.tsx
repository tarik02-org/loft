import { useModels } from "@loft/client/queries/lists";
import { useSetTurnLimits } from "@loft/client/queries/models";
import { partsOf } from "@loft/domain/Model";
import type { MarkedProvider } from "@loft/domain/Provider";
import { NO_TURN_LIMITS } from "@loft/domain/TurnSlot";
import type { TurnLimits } from "@loft/domain/TurnSlot";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Select } from "@loft/ui/select";
import { XIcon } from "lucide-react";
import { useState } from "react";

/** In a line with what else there is to say of a provider. */
export const limitsInShort = ({ all, models }: TurnLimits = NO_TURN_LIMITS): string => {
  const count = Object.keys(models).length;
  return [
    ...(all === undefined ? [] : [`${all} at a time`]),
    ...(count === 0 ? [] : [`limits for ${count === 1 ? "1 model" : `${count} models`}`]),
  ].join(", ");
};

interface TurnLimitsDialogProps {
  readonly provider: MarkedProvider;
  readonly onClose: () => void;
}

/** Asks how many threads may work at once with a provider, and with single models of it. */
export function TurnLimitsDialog({ provider: { name, turnLimits = NO_TURN_LIMITS }, onClose }: TurnLimitsDialogProps) {
  const save = useSetTurnLimits();
  const [all, setAll] = useState(String(turnLimits.all ?? ""));
  const [own, setOwn] = useState<ReadonlyArray<readonly [model: string, most: string]>>(
    Object.entries(turnLimits.models).map(([model, most]) => [model, String(most)]),
  );
  const others = useModels().flatMap(({ id, name: title }) => {
    const { provider, name: model } = partsOf(id);
    return provider === name && own.every(([one]) => one !== model) ? [[model, title] as const] : [];
  });

  return (
    <FormDialog
      title={`Limits of ${name}`}
      onClose={onClose}
      onSubmit={() =>
        save.mutateAsync({
          name,
          limits: {
            ...(all === "" ? {} : { all: Number(all) }),
            models: Object.fromEntries(own.flatMap(([model, most]) => (most === "" ? [] : [[model, Number(most)]]))),
          },
        })
      }
    >
      <Field
        label="Threads at a time"
        aria-label="Threads at a time"
        hint="More wait for their turn, yours first. Subagents count too. Empty means no limit."
        type="number"
        min={1}
        max={1000}
        value={all}
        onChange={({ currentTarget }) => {
          setAll(currentTarget.value);
        }}
      />
      <FieldGroup label="Of a single model">
        <div className="grid gap-2">
          {own.map(([model, most]) => (
            <div key={model} className="flex items-center gap-2">
              <span className="min-w-0 grow truncate text-sm">{model}</span>
              <Input
                required
                type="number"
                min={1}
                max={1000}
                className="w-20 shrink-0"
                aria-label={`At a time with ${model}`}
                value={most}
                onChange={({ currentTarget: { value } }) => {
                  setOwn(own.map((one) => (one[0] === model ? [model, value] : one)));
                }}
              />
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={`Remove the limit of ${model}`}
                onClick={() => {
                  setOwn(own.filter(([one]) => one !== model));
                }}
              >
                <XIcon />
              </Button>
            </div>
          ))}
          {others.length > 0 && (
            <Select
              aria-label="Add a model"
              says="Add a model…"
              value={null}
              options={others}
              onChange={(model) => {
                setOwn([...own, [model, "1"]]);
              }}
            />
          )}
        </div>
      </FieldGroup>
    </FormDialog>
  );
}
