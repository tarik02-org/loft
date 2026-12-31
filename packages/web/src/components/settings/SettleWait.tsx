import { settleWait } from "@loft/client/projects/projectFacts";
import { SETTLE_DAYS } from "@loft/domain/Settings";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Field, Labeled } from "@loft/ui/fields";
import { Select } from "@loft/ui/select";
import { useState } from "react";

const CHOICES = [
  ["0", "At once"],
  ["1", "After an hour"],
  ["24", "After a day"],
  ["custom", "Custom…"],
  ["never", "Never"],
] as const;

const MINUTES = { minutes: 1, hours: 60, days: 1440 } as const;

interface SettleWaitProps {
  readonly title: string;
  readonly hours: number | undefined;
  readonly onChange: (hours: number | undefined) => void;
  readonly onSave: (hours: number) => Promise<unknown> | void;
}

export function SettleWait({ title, hours, onChange, onSave }: SettleWaitProps) {
  const [unit, setUnit] = useState<keyof typeof MINUTES>();
  const choice = hours === undefined ? "never" : CHOICES.find(([id]) => id === String(hours))?.[0];
  const custom = hours !== undefined && choice === undefined ? settleWait(hours) : undefined;
  return (
    <>
      <Select
        aria-label={title}
        value={choice ?? null}
        says={custom && `After ${custom.text}`}
        options={CHOICES}
        onChange={(chosen) => {
          if (chosen === "custom") {
            setUnit(custom?.unit ?? "minutes");
          } else {
            onChange(chosen === "never" ? undefined : Number(chosen));
          }
        }}
      />
      <DialogPresence>
        {unit !== undefined ? (
          <FormDialog
            title={title}
            onClose={() => setUnit(undefined)}
            onSubmit={(form) => Promise.resolve(onSave((Number(form.get("wait")) * MINUTES[unit]) / 60))}
          >
            <div className="grid grid-cols-2 gap-3">
              <Field
                label="Wait"
                name="wait"
                type="number"
                required
                min={1}
                max={(SETTLE_DAYS.max * MINUTES.days) / MINUTES[unit]}
                defaultValue={custom?.amount}
              />
              <Labeled label="Unit">
                <Select
                  aria-label="Unit"
                  options={[
                    ["minutes", "Minutes"],
                    ["hours", "Hours"],
                    ["days", "Days"],
                  ]}
                  value={unit}
                  onChange={setUnit}
                />
              </Labeled>
            </div>
          </FormDialog>
        ) : undefined}
      </DialogPresence>
    </>
  );
}
