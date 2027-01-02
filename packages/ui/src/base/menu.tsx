import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon, ChevronRightIcon, SearchIcon } from "lucide-react";
import type * as React from "react";

import { WhileHere } from "#/page/here.tsx";
import { cn } from "#/base/utils.ts";
import type { Plain } from "#/base/utils.ts";
import { renderClosingPositioner } from "./closing-positioner.tsx";
import { Input, type InputProps } from "./input.tsx";
import { Spinner } from "./spinner.tsx";
import { OpenPopupRegistration } from "./open-popups.tsx";

function Menu<Payload>(props: MenuPrimitive.Root.Props<Payload>) {
  return <MenuPrimitive.Root {...props} />;
}

function MenuTrigger({ className, children, ...props }: Plain<MenuPrimitive.Trigger.Props>) {
  return (
    <MenuPrimitive.Trigger className={className} data-slot="menu-trigger" {...props}>
      {children}
    </MenuPrimitive.Trigger>
  );
}

function MenuPopup({
  children,
  className,
  sideOffset = 4,
  align = "center",
  alignOffset,
  side = "bottom",
  collisionAvoidance,
  anchor,
  container,
  ...props
}: Plain<MenuPrimitive.Popup.Props> & {
  align?: MenuPrimitive.Positioner.Props["align"];
  sideOffset?: MenuPrimitive.Positioner.Props["sideOffset"];
  alignOffset?: MenuPrimitive.Positioner.Props["alignOffset"];
  side?: MenuPrimitive.Positioner.Props["side"];
  collisionAvoidance?: MenuPrimitive.Positioner.Props["collisionAvoidance"];
  anchor?: MenuPrimitive.Positioner.Props["anchor"];
  /** Where it is drawn: of what is in fullscreen, nothing beside it is seen. */
  container?: MenuPrimitive.Portal.Props["container"];
}) {
  return (
    <WhileHere>
      <MenuPrimitive.Portal container={container}>
        <OpenPopupRegistration />
        <MenuPrimitive.Positioner
          align={align}
          alignOffset={alignOffset}
          anchor={anchor}
          collisionAvoidance={collisionAvoidance}
          className="z-[130] data-anchor-hidden:pointer-events-none data-anchor-hidden:opacity-0"
          data-slot="menu-positioner"
          render={renderClosingPositioner}
          side={side}
          sideOffset={sideOffset}
        >
          <MenuPrimitive.Popup
            className={cn(
              "glass-popup relative isolate flex origin-(--transform-origin) rounded-lg shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] outline-none focus:outline-none dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]",
              // Electron drag hit-testing ignores z-index; opt portaled menus out to keep overlapping rows
              // hoverable.
              "[-webkit-app-region:no-drag]",
              "max-w-[calc(100vw-2rem)] min-w-[min(10rem,calc(100vw-2rem))]",
              className,
            )}
            data-slot="menu-popup"
            {...props}
          >
            <div className="max-h-(--available-height) w-full overflow-y-auto p-1">{children}</div>
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </WhileHere>
  );
}

const forcedColorsHighlightClassName =
  "forced-colors:data-highlighted:bg-[Highlight]! forced-colors:data-highlighted:text-[HighlightText]! forced-colors:data-highlighted:forced-color-adjust-none forced-colors:data-highlighted:[&_*]:text-[HighlightText]! forced-colors:data-highlighted:[&_[data-slot=kbd]]:bg-transparent!";

const forcedColorsOpenSubmenuClassName =
  "forced-colors:data-popup-open:bg-[Highlight]! forced-colors:data-popup-open:text-[HighlightText]! forced-colors:data-popup-open:forced-color-adjust-none forced-colors:data-popup-open:[&_*]:text-[HighlightText]! forced-colors:data-popup-open:[&_[data-slot=kbd]]:bg-transparent!";

/** A menu's filter field, drawn like `ComboboxSearchInput` so every searchable popup matches. */
function MenuSearchInput({
  busy = false,
  onKeyDown,
  ...props
}: Omit<InputProps, "className" | "size" | "unstyled"> & { busy?: boolean }) {
  return (
    <label className="block min-w-0 shrink-0 cursor-text px-2 pt-1.5 pb-1">
      <div className="relative -translate-y-px border-b border-border/70 pb-1.5 transition-colors focus-within:border-ring">
        {busy ? (
          <Spinner aria-hidden="true" size="md" tone="muted" className="pointer-events-none absolute top-1.5 left-0" />
        ) : (
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1.5 left-0 size-4 shrink-0 text-faint-foreground"
          />
        )}
        <Input
          {...props}
          className="rounded-none bg-transparent text-sm [&_input]:h-6.5 [&_input]:pl-5 [&_input]:font-sans [&_input]:leading-6.5"
          size="sm"
          unstyled
          onKeyDown={(event) => {
            // Menu typeahead would otherwise take the letters; arrows still reach the items.
            const { key, shiftKey, ctrlKey, altKey, metaKey } = event;
            const emptyHorizontal =
              (key === "ArrowLeft" || key === "ArrowRight") &&
              !(shiftKey || ctrlKey || altKey || metaKey) &&
              event.currentTarget.value === "";
            if (!emptyHorizontal && key !== "ArrowDown" && key !== "ArrowUp" && key !== "Escape") {
              event.stopPropagation();
            }
            onKeyDown?.(event);
          }}
        />
      </div>
    </label>
  );
}

/** Around a menu, or a submenu, that has a `MenuFilterInput`. Its items are in a `MenuList`. */
const MenuFilter = MenuPrimitive.FilterProvider;

function MenuFilterInput(props: React.ComponentProps<typeof MenuSearchInput>) {
  return <MenuSearchInput {...props} render={<MenuPrimitive.Input />} />;
}

function MenuList(props: MenuPrimitive.List.Props) {
  return <MenuPrimitive.List data-slot="menu-list" {...props} />;
}

function MenuItem({
  className,
  variant = "default",
  ...props
}: Plain<MenuPrimitive.Item.Props> & {
  variant?: "default" | "destructive";
}) {
  return (
    <MenuPrimitive.Item
      className={cn(
        "[&>svg]:-mx-0.5 flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-none data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-accent data-inset:ps-8 data-[variant=destructive]:text-destructive-foreground data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&>svg:not([class*='opacity-'])]:opacity-80 [&>svg:not([class*='size-'])]:size-4.5 sm:[&>svg:not([class*='size-'])]:size-4 [&>svg:not([class*='text-'])]:text-muted-foreground data-[variant=destructive]:[&>svg:not([class*='text-'])]:text-current [&>svg]:pointer-events-none [&>svg]:shrink-0",
        className,
        forcedColorsHighlightClassName,
      )}
      data-slot="menu-item"
      data-variant={variant}
      {...props}
    />
  );
}

/** A link in a line of a menu that is only read. The keys reach it as they do the items. */
function MenuTextLink({ className, ...props }: Plain<MenuPrimitive.LinkItem.Props>) {
  return (
    <MenuPrimitive.LinkItem
      className={cn("data-highlighted:text-foreground", className, forcedColorsHighlightClassName)}
      closeOnClick
      data-slot="menu-text-link"
      {...props}
    />
  );
}

/** A button within a line of text. The menu stays open, as the line says what became of it. */
function MenuTextButton({ className, ...props }: Plain<MenuPrimitive.Item.Props>) {
  return (
    <MenuPrimitive.Item
      className={cn("data-highlighted:text-foreground", className, forcedColorsHighlightClassName)}
      closeOnClick={false}
      nativeButton
      data-slot="menu-text-button"
      {...props}
    />
  );
}

function MenuItemLabel({ className, ...props }: React.ComponentProps<"span">) {
  return <span data-slot="menu-item-label" className={cn("min-w-0 truncate", className)} {...props} />;
}

function MenuCheckboxItem({ className, children, ...props }: Plain<MenuPrimitive.CheckboxItem.Props>) {
  return (
    <MenuPrimitive.CheckboxItem
      className={cn(
        "grid min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-pointer items-center gap-2 rounded-sm py-1 ps-2 text-base text-foreground outline-none data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0 grid-cols-[1rem_minmax(0,1fr)] pe-4",
        className,
        forcedColorsHighlightClassName,
      )}
      data-slot="menu-checkbox-item"
      {...props}
    >
      <MenuPrimitive.CheckboxItemIndicator className="col-start-1">
        <CheckIcon strokeWidth={1.75} />
      </MenuPrimitive.CheckboxItemIndicator>
      <span className="col-start-2">{children}</span>
    </MenuPrimitive.CheckboxItem>
  );
}

/** Items under a word of their own. */
function MenuGroup({ heading, children }: { readonly heading: string; readonly children: React.ReactNode }) {
  return (
    <MenuPrimitive.Group>
      <MenuPrimitive.GroupLabel className="px-2 py-1.5 text-xs font-medium text-muted-foreground">
        {heading}
      </MenuPrimitive.GroupLabel>
      {children}
    </MenuPrimitive.Group>
  );
}

function MenuRadioGroup(props: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="menu-radio-group" {...props} />;
}

function MenuRadioItem({ className, children, ...props }: Plain<MenuPrimitive.RadioItem.Props>) {
  return (
    <MenuPrimitive.RadioItem
      className={cn(
        "[&_svg]:-mx-0.5 flex min-h-8 in-data-[side=none]:min-w-[calc(var(--anchor-width)+1.25rem)] cursor-pointer items-center rounded-sm px-2 py-1 text-base text-foreground outline-none data-checked:bg-foreground/[0.08] data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
        forcedColorsHighlightClassName,
      )}
      data-slot="menu-radio-item"
      {...props}
    >
      <span className="min-w-0 flex-1">{children}</span>
    </MenuPrimitive.RadioItem>
  );
}

function MenuSeparator({ className, ...props }: Plain<MenuPrimitive.Separator.Props>) {
  return (
    <MenuPrimitive.Separator
      className={cn("mx-2 my-1 h-px bg-border forced-colors:bg-[GrayText]", className)}
      data-slot="menu-separator"
      {...props}
    />
  );
}

function MenuShortcut({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn("ms-auto font-medium font-sans text-secondary-label text-xs tracking-widest", className)}
      data-slot="menu-shortcut"
      {...props}
    />
  );
}

// Trailing value on a menu row, such as the time a snooze preset wakes at.
// Reads as text at the row's size; MenuShortcut is only for key chords.
function MenuItemDetail({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn("ms-auto shrink-0 ps-4 text-secondary-label tabular-nums", className)}
      data-slot="menu-item-detail"
      {...props}
    />
  );
}

function MenuSub(props: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="menu-sub" {...props} />;
}

function MenuSubTrigger({ className, children, ...props }: Plain<MenuPrimitive.SubmenuTrigger.Props>) {
  return (
    <MenuPrimitive.SubmenuTrigger
      className={cn(
        // Exclude the last SVG so leading-icon margin rules cannot remove the chevron's ms-auto alignment.
        "[&>svg:not(:last-child)]:-mx-0.5 flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-base text-foreground outline-none data-disabled:cursor-not-allowed data-disabled:pointer-events-none data-highlighted:bg-accent data-popup-open:bg-accent data-inset:ps-8 data-highlighted:text-accent-foreground data-popup-open:text-accent-foreground data-disabled:opacity-64 sm:min-h-7 sm:text-sm [&_svg:not([class*='size-'])]:size-4.5 sm:[&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground [&>svg:not(:last-child):not([class*='opacity-'])]:opacity-80 [&_svg]:pointer-events-none [&>svg]:shrink-0",
        className,
        forcedColorsHighlightClassName,
        forcedColorsOpenSubmenuClassName,
      )}
      data-slot="menu-sub-trigger"
      {...props}
    >
      {children}
      <ChevronRightIcon className="-me-0.5 ms-auto opacity-80" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

function MenuSubPopup({
  className,
  sideOffset = 0,
  alignOffset,
  align = "start",
  ...props
}: Plain<MenuPrimitive.Popup.Props> & {
  align?: MenuPrimitive.Positioner.Props["align"];
  sideOffset?: MenuPrimitive.Positioner.Props["sideOffset"];
  alignOffset?: MenuPrimitive.Positioner.Props["alignOffset"];
}) {
  const defaultAlignOffset = align !== "center" ? -5 : undefined;

  return (
    <MenuPopup
      align={align}
      alignOffset={alignOffset ?? defaultAlignOffset}
      className={className}
      data-slot="menu-sub-content"
      side="inline-end"
      sideOffset={sideOffset}
      {...props}
    />
  );
}

export {
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuSearchInput,
  MenuFilter,
  MenuFilterInput,
  MenuList,
  MenuItem,
  MenuTextButton,
  MenuTextLink,
  MenuItemLabel,
  MenuCheckboxItem,
  MenuGroup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuItemDetail,
  MenuShortcut,
  MenuSub,
  MenuSubTrigger,
  MenuSubPopup,
};
