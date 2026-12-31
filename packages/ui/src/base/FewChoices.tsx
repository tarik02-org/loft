import { Select as SelectPrimitive } from "@base-ui/react/select";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";

import { cn } from "#/base/utils.ts";
import { WhileHere } from "#/page/here.tsx";

import { OpenPopupRegistration } from "./open-popups.tsx";
import {
  isGroup,
  leavesOf,
  ONE_CHOSEN,
  OPTION_HEADING,
  OPTION_ROW,
  OptionText,
  SelectSign,
  selectTrigger,
} from "./selectParts.tsx";
import type { ChoiceListProps, SelectOption } from "./selectParts.tsx";

const Item = ({ option, several }: { readonly option: SelectOption; readonly several: boolean }) => (
  <SelectPrimitive.Item
    value={option[0]}
    disabled={option[3] !== undefined}
    className={cn(OPTION_ROW, !several && ONE_CHOSEN)}
  >
    <OptionText
      option={option}
      several={several}
      nameIn={(name) => <SelectPrimitive.ItemText className="min-w-0 flex-1">{name}</SelectPrimitive.ItemText>}
    />
  </SelectPrimitive.Item>
);

/** Choices that are all in sight at once. Letters go to the one that begins with them. */
export function FewChoices<Value extends string, Several extends boolean>({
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
  return (
    <SelectPrimitive.Root<Value, Several>
      items={leavesOf(options).map(([id, text]) => ({ value: id, label: text }))}
      multiple={several}
      value={value}
      onValueChange={(next) => {
        if (next !== null) {
          onChange(next);
        }
      }}
      open={isOpen}
      onOpenChange={onOpenChange}
      {...(name === undefined ? {} : { name })}
      required={required}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger aria-label={label} className={selectTrigger(className)}>
        {shown}
        <SelectSign />
      </SelectPrimitive.Trigger>
      <WhileHere>
        <SelectPrimitive.Portal>
          <OpenPopupRegistration />
          <SelectPrimitive.Positioner sideOffset={4} align="start" alignItemWithTrigger={false} className="z-[130]">
            <SelectPrimitive.Popup className="isolate origin-(--transform-origin) rounded-lg text-foreground outline-none">
              <SelectPrimitive.ScrollUpArrow className="top-0 z-50 flex h-6 w-full cursor-default items-center justify-center rounded-t-lg bg-popover">
                <ChevronUpIcon className="size-4" />
              </SelectPrimitive.ScrollUpArrow>
              <div className="glass-popup relative h-full min-w-(--anchor-width) rounded-lg shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]">
                <SelectPrimitive.List className="max-h-(--available-height) overflow-y-auto p-1">
                  {options.map((option) =>
                    isGroup(option) ? (
                      <SelectPrimitive.Group key={`group ${option.heading}`}>
                        <SelectPrimitive.GroupLabel className={OPTION_HEADING}>
                          {option.heading}
                        </SelectPrimitive.GroupLabel>
                        {option.options.map((one) => (
                          <Item key={one[0]} option={one} several={several} />
                        ))}
                      </SelectPrimitive.Group>
                    ) : (
                      <Item key={option[0]} option={option} several={several} />
                    ),
                  )}
                </SelectPrimitive.List>
              </div>
              <SelectPrimitive.ScrollDownArrow className="bottom-0 z-50 flex h-6 w-full cursor-default items-center justify-center rounded-b-lg bg-popover">
                <ChevronDownIcon className="size-4" />
              </SelectPrimitive.ScrollDownArrow>
            </SelectPrimitive.Popup>
          </SelectPrimitive.Positioner>
        </SelectPrimitive.Portal>
      </WhileHere>
    </SelectPrimitive.Root>
  );
}
