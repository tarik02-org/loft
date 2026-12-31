import { useState } from "react";
import type { ReactNode } from "react";

import { FewChoices } from "#/base/FewChoices.tsx";
import { ManyChoices } from "#/base/ManyChoices.tsx";
import { leavesOf, SELECT_LOOK, ShownOption } from "#/base/selectParts.tsx";
import type { ChoiceListProps, SelectOption, SelectOptionGroup, SelectOptions } from "#/base/selectParts.tsx";

// The browser's own is not used: its list is drawn by the system, which on Windows takes our color for the text and its
// own for what is behind it.

export { SELECT_LOOK };
export type { SelectOption, SelectOptionGroup };

/** As many as one takes in at a look, and as are in sight without scrolling. With more, the list has a search. */
const AT_A_LOOK = 10;

function Choices<Value extends string, Several extends boolean>(
  props: Omit<ChoiceListProps<Value, Several>, "isOpen" | "onOpenChange">,
) {
  const [isOpen, setIsOpen] = useState(false);
  const areMany = leavesOf(props.options).length > AT_A_LOOK;
  const [areShownMany, setAreShownMany] = useState(areMany);
  // While somebody chooses, the list stays the one that was opened.
  if (!isOpen && areShownMany !== areMany) {
    setAreShownMany(areMany);
  }
  const List = areShownMany ? ManyChoices : FewChoices;
  return <List {...props} isOpen={isOpen} onOpenChange={setIsOpen} />;
}

interface OfAnySelect<Value extends string> {
  readonly options: SelectOptions<Value>;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly "aria-label"?: string;
  /** Stands in the field in place of what is chosen, for one that has no room for it, or says it beside. */
  readonly says?: ReactNode;
}

type SelectProps<Value extends string> = OfAnySelect<Value> & {
  readonly onChange?: (value: Value) => void;
  /** What a form has it by. */
  readonly name?: string;
  /** Whether a form is held back while the value is empty. */
  readonly required?: boolean;
} & (
    | {
        /** `null` while nothing is chosen. */
        readonly value: NoInfer<Value> | null;
        readonly defaultValue?: never;
      }
    /** One that keeps itself what was chosen, for its form. */
    | { readonly value?: never; readonly defaultValue?: NoInfer<Value> }
  );

/** One of some, by a word. With more than a few the list has a search in it. */
export function Select<Value extends string>({
  options,
  value,
  defaultValue,
  onChange,
  says,
  "aria-label": label,
  ...props
}: SelectProps<Value>) {
  const [own, setOwn] = useState(defaultValue);
  const all = leavesOf(options);
  // As the browser's own: without a word it is the first one.
  const chosen = value === undefined ? (own ?? all[0]?.[0] ?? null) : value;
  return (
    <Choices<Value, false>
      {...props}
      options={options}
      several={false}
      value={chosen}
      onChange={(next) => {
        setOwn(next);
        onChange?.(next);
      }}
      label={label}
      shown={says ?? <ShownOption option={all.find(([id]) => id === chosen)} />}
    />
  );
}

interface SelectSeveralProps<Value extends string> extends OfAnySelect<Value> {
  readonly value: ReadonlyArray<NoInfer<Value>>;
  readonly onChange: (value: ReadonlyArray<Value>) => void;
  /** What it is with none of them: "All repositories". It is the first row, which takes all others away. */
  readonly none: string;
  /** What many of them are, where their names do not fit: "3 repositories". */
  readonly countOf: (count: number) => string;
}

/** The first row. No choice has this value. */
const NONE = "";
/** As many letters as a field has room for beside another one. */
const FITS = 28;

/** Any number of some. The list stays open while one chooses. */
export function SelectSeveral<Value extends string>({
  options,
  value,
  onChange,
  none,
  countOf,
  says,
  "aria-label": label,
  ...props
}: SelectSeveralProps<Value>) {
  const names = leavesOf(options).flatMap(([id, name]) => (value.includes(id) ? [name] : []));
  const together = names.join(", ");
  const areNamed = names.length === value.length && (names.length === 1 || together.length <= FITS);
  const said = value.length === 0 ? none : areNamed ? together : countOf(value.length);
  return (
    <Choices<Value | typeof NONE, true>
      {...props}
      options={[[NONE, none], ...options]}
      several
      value={value.length === 0 ? [NONE] : value}
      onChange={(next) => {
        onChange(value.length > 0 && next.includes(NONE) ? [] : next.filter((one): one is Value => one !== NONE));
      }}
      label={label}
      shown={says ?? <span className="min-w-0 flex-1 truncate">{said}</span>}
    />
  );
}
