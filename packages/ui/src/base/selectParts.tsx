import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "#/base/utils.ts";

// What a list of choices has in common with one that has a search in it.

/** Of a field that opens a list, whatever the list is. */
export const SELECT_LOOK =
  "h-8.5 min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-start text-base font-normal outline-none select-none focus-visible:ring-2 focus-visible:ring-ring sm:h-7.5 sm:text-sm dark:bg-input/32";

export const selectTrigger = (className: string | undefined): string =>
  cn(
    SELECT_LOOK,
    "inline-flex justify-between data-disabled:cursor-default data-disabled:opacity-64 disabled:cursor-default disabled:opacity-64",
    className,
  );

export type SelectOption<Value extends string = string> = readonly [
  value: Value,
  label: string,
  mark?: ReactNode,
  /** Why it cannot be chosen. */
  whyNot?: string | undefined,
];
export interface SelectOptionGroup<Value extends string = string> {
  readonly heading: string;
  readonly options: ReadonlyArray<SelectOption<Value>>;
}
export type SelectOptions<Value extends string = string> = ReadonlyArray<
  SelectOption<Value> | SelectOptionGroup<Value>
>;

export const isGroup = <Value extends string>(
  option: SelectOption<Value> | SelectOptionGroup<Value>,
): option is SelectOptionGroup<Value> => "heading" in option;

export const leavesOf = <Value extends string>(options: SelectOptions<Value>): ReadonlyArray<SelectOption<Value>> =>
  options.flatMap((option) => (isGroup(option) ? option.options : [option]));

export const OPTION_ROW =
  "group flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-base outline-none data-disabled:pointer-events-none data-disabled:opacity-64 data-highlighted:bg-accent data-highlighted:text-accent-foreground sm:min-h-7 sm:text-sm forced-colors:data-highlighted:bg-[Highlight]! forced-colors:data-highlighted:text-[HighlightText]!";
/** Where only one can be, it is seen by its ground. */
export const ONE_CHOSEN = "data-selected:bg-foreground/[0.08]";

export const OPTION_HEADING = "px-2 py-1.5 text-xs font-medium text-muted-foreground";

/** What both lists do with the field that they are opened by, and with what is chosen in them. */
export interface ChoiceListProps<Value extends string, Several extends boolean> {
  readonly options: SelectOptions<Value>;
  readonly several: Several;
  /** `null` while nothing is chosen. */
  readonly value: (Several extends true ? ReadonlyArray<Value> : Value) | null;
  readonly onChange: (next: Several extends true ? ReadonlyArray<Value> : Value) => void;
  /** What stands in the field. */
  readonly shown: ReactNode;
  readonly name?: string | undefined;
  readonly required?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly className?: string | undefined;
  readonly label?: string | undefined;
  readonly isOpen: boolean;
  readonly onOpenChange: (isOpen: boolean) => void;
}

interface OptionTextProps {
  readonly option: SelectOption;
  /** Whether it has a place for a check before it. */
  readonly several: boolean;
  /** Around the name, where the list has to know it. */
  readonly nameIn?: (name: string) => ReactNode;
}

export const OptionText = ({ option: [, label, mark, whyNot], several, nameIn }: OptionTextProps) => (
  <>
    {several && <CheckIcon aria-hidden className="invisible size-4 shrink-0 group-data-selected:visible" />}
    {mark}
    {nameIn?.(label) ?? <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>}
    {whyNot !== undefined && <span className="text-xs text-muted-foreground">{whyNot}</span>}
  </>
);

/** What a field says of the one that is chosen in it, or that none is yet. */
export const ShownOption = ({ option }: { readonly option: SelectOption | undefined }) => (
  <>
    {option?.[2]}
    <span className={cn("min-w-0 flex-1 truncate", option === undefined && "text-muted-foreground")}>
      {option?.[1] ?? "Choose…"}
    </span>
  </>
);

export const SelectSign = () => <ChevronDownIcon aria-hidden className="-me-1 size-3.5 shrink-0 opacity-70" />;
