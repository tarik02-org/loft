import { Combobox } from "@base-ui/react/combobox";
import * as SearchWords from "@loft/utils/SearchWords";
import { useId, useRef } from "react";

import { cn } from "#/base/utils.ts";
import { WhileHere } from "#/page/here.tsx";
import { useIsPhone } from "#/page/useIsPhone.ts";

import { Finder, PICKER_LIST, PICKER_ROWS, PickerSheet } from "./PickerField.tsx";
import { SearchLine } from "./SearchList.tsx";
import { OpenPopupRegistration } from "./open-popups.tsx";
import {
  isGroup,
  ONE_CHOSEN,
  OPTION_HEADING,
  OPTION_ROW,
  OptionText,
  SelectSign,
  selectTrigger,
} from "./selectParts.tsx";
import type { ChoiceListProps, SelectOption, SelectOptions } from "./selectParts.tsx";

interface Row<Value extends string> {
  readonly option: SelectOption<Value>;
  readonly heading: string;
}
interface Rows<Value extends string> {
  readonly heading: string;
  readonly items: ReadonlyArray<Row<Value>>;
}

/** Each in a group, as Base UI has either all of them in some or none: those without a heading are in one without. */
const groupsOf = <Value extends string>(options: SelectOptions<Value>): ReadonlyArray<Rows<Value>> => {
  const loose = options.flatMap((option) => (isGroup(option) ? [] : [{ option, heading: "" }]));
  return [
    ...(loose.length === 0 ? [] : [{ heading: "", items: loose }]),
    ...options.filter(isGroup).map(({ heading, options: own }) => ({
      heading,
      items: own.map((option) => ({ option, heading })),
    })),
  ];
};

const isFound = <Value extends string>({ option, heading }: Row<Value>, query: string): boolean =>
  SearchWords.areIn(`${heading} ${option[1]}`, SearchWords.of(query));

/** More choices than one takes in at a look, below a field that finds them. On a phone they come from below. */
export function ManyChoices<Value extends string, Several extends boolean>({
  options,
  several,
  value,
  onChange,
  shown,
  name,
  required = false,
  disabled = false,
  className,
  label,
  isOpen,
  onOpenChange,
}: ChoiceListProps<Value, Several>) {
  const isPhone = useIsPhone();
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const items = Combobox.createItems(groupsOf(options), {
    getValue: ({ option }: Row<Value>) => option[0],
    getLabel: ({ option }: Row<Value>) => option[1],
  });
  const search = label === undefined ? "Search" : `Search: ${label}`;
  const list = (
    <div id={listId} className={PICKER_LIST}>
      <Finder label={search} placeholder="Search" {...(isPhone ? {} : { takesFocus: false })} />
      <Combobox.Empty>
        <SearchLine>No results</SearchLine>
      </Combobox.Empty>
      <Combobox.List aria-label={label} className={cn(PICKER_ROWS, "data-empty:hidden")}>
        {({ heading, items: own }: Rows<Value>) => (
          <Combobox.Group key={heading} items={own}>
            {heading !== "" && <Combobox.GroupLabel className={OPTION_HEADING}>{heading}</Combobox.GroupLabel>}
            <Combobox.Collection>
              {({ option }: Row<Value>) => (
                <Combobox.Item
                  key={option[0]}
                  value={option[0]}
                  disabled={option[3] !== undefined}
                  className={cn(OPTION_ROW, "max-md:min-h-12", !several && ONE_CHOSEN)}
                >
                  <OptionText option={option} several={several} />
                </Combobox.Item>
              )}
            </Combobox.Collection>
          </Combobox.Group>
        )}
      </Combobox.List>
    </div>
  );
  return (
    <Combobox.Root<Value, Several, Row<Value>>
      items={items}
      filter={isFound}
      autoHighlight
      multiple={several}
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      onInputValueChange={(_words, details) => {
        // Who has found some goes on with the next of them.
        if (details.isItemPress === true) {
          details.cancel();
        }
      }}
      inline={isPhone}
      open={isOpen}
      onOpenChange={onOpenChange}
      {...(name === undefined ? {} : { name })}
      required={required}
      disabled={disabled}
    >
      {isPhone ? (
        <>
          {/* One of `Combobox` takes a list without a popup of its own for open already. */}
          <button
            ref={button}
            type="button"
            role="combobox"
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-controls={listId}
            disabled={disabled}
            className={selectTrigger(className)}
            onClick={() => {
              onOpenChange(true);
            }}
          >
            {shown}
            <SelectSign />
          </button>
          <PickerSheet label={label ?? "Choose"} open={isOpen} onOpenChange={onOpenChange} from={button}>
            {list}
          </PickerSheet>
        </>
      ) : (
        <>
          <Combobox.Trigger aria-label={label} className={selectTrigger(className)}>
            {shown}
            <SelectSign />
          </Combobox.Trigger>
          <WhileHere>
            <Combobox.Portal>
              <OpenPopupRegistration />
              <Combobox.Positioner sideOffset={4} align="start" className="z-[130]">
                <Combobox.Popup
                  aria-label={label}
                  className="glass-popup isolate flex max-h-(--available-height) w-[max(var(--anchor-width),--spacing(72))] max-w-(--available-width) flex-col overflow-hidden rounded-lg text-foreground shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] outline-none dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]"
                >
                  {list}
                </Combobox.Popup>
              </Combobox.Positioner>
            </Combobox.Portal>
          </WhileHere>
        </>
      )}
    </Combobox.Root>
  );
}
