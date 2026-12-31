import { ToggleGroup } from "@base-ui/react/toggle-group";
import type { ComponentType } from "react";

import { Toggle } from "#/base/toggle.tsx";
import { cn } from "#/base/utils.ts";

interface ChoiceProps<Id extends string> {
  readonly label: string;
  /** One with an icon shows only that. */
  readonly options: ReadonlyArray<{
    readonly id: Id;
    readonly name: string;
    readonly icon?: ComponentType<{ readonly className?: string }>;
    /** More than its name says. */
    readonly tip?: string | undefined;
  }>;
  readonly value: NoInfer<Id>;
  readonly size?: "segmented" | "sm";
  readonly className?: string;
  readonly onChange: (id: Id) => void;
}

/** One of two or three things, side by side as one control. In a form it is `OneOf`. */
export const Choice = <Id extends string>({
  label,
  options,
  value,
  size = "segmented",
  className,
  onChange,
}: ChoiceProps<Id>) => (
  <ToggleGroup
    aria-label={label}
    data-planned=""
    className={cn(
      "flex w-fit gap-0.5 rounded-lg bg-input/40 p-0.5 *:focus-visible:z-10 *:pointer-coarse:after:min-w-auto",
      className,
    )}
    value={[value]}
    onValueChange={([next]) => {
      const chosen = options.find(({ id }) => id === next);
      if (chosen !== undefined) {
        onChange(chosen.id);
      }
    }}
  >
    {options.map(({ id, name, icon: Icon, tip }) =>
      Icon === undefined ? (
        <Toggle key={id} value={id} variant="segmented" size={size} title={tip}>
          {name}
        </Toggle>
      ) : (
        <Toggle key={id} value={id} variant="segmented" size={size} aria-label={name} title={name}>
          <Icon className="size-3.5" />
        </Toggle>
      ),
    )}
  </ToggleGroup>
);
