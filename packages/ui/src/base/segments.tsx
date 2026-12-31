import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";

import { cn } from "#/base/utils.ts";

interface SegmentsProps<Id extends string> {
  /** What it is about, for who cannot see what stands beside it. */
  readonly label: string;
  readonly options: ReadonlyArray<{ readonly id: Id; readonly name: string }>;
  readonly value: NoInfer<Id>;
  readonly disabled?: boolean;
  readonly onChange: (id: Id) => void;
}

/** One of two or three things at the end of a row, which has the words for it. `OneOf` is for forms. */
export function Segments<Id extends string>({ label, options, value, disabled = false, onChange }: SegmentsProps<Id>) {
  return (
    <RadioGroup<Id>
      aria-label={label}
      data-planned=""
      disabled={disabled}
      className={cn("inline-flex h-7 overflow-hidden rounded-md border", disabled && "opacity-64")}
      value={value}
      onValueChange={onChange}
    >
      {options.map(({ id, name }) => (
        <Radio.Root
          key={id}
          value={id}
          className={cn(
            "flex cursor-pointer items-center px-2.5 text-xs outline-none select-none not-first:border-s focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-disabled:cursor-default",
            id === value ? "bg-chosen font-medium text-foreground" : "text-muted-foreground hover:bg-accent",
          )}
        >
          {name}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
