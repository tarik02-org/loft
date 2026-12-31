import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@loft/ui/menu";
import { ChevronsUpDownIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { ModelOption } from "@loft/client/choosing/modelOptions";

/** One line for each thing that is chosen for something: what it is, and what it is now. */
export const OPTION =
  "flex min-h-12 w-full cursor-pointer items-center gap-2 px-3.5 text-start text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent";

export const OptionValue = ({ children }: { readonly children: ReactNode }) => (
  <>
    <span className="ms-auto flex min-w-0 items-center gap-1.5 truncate text-muted-foreground">{children}</span>
    <ChevronsUpDownIcon aria-hidden className="size-4 shrink-0 text-faint-foreground" />
  </>
);

interface OptionRowProps<Id extends string> extends ModelOption<Id> {
  /** Before what it is now. */
  readonly mark?: ReactNode;
  /** Before each that it could be. */
  readonly markOf?: (id: Id) => ReactNode;
  readonly noteTitle?: string | undefined;
  readonly isOpenAtFirst?: boolean;
}

export const OptionRow = <Id extends string>({
  label,
  now,
  mark: ofNow,
  markOf,
  noteTitle,
  value,
  options,
  usual,
  said,
  isOpenAtFirst = false,
  onChoose,
}: OptionRowProps<Id>) => (
  <div>
    <Menu defaultOpen={isOpenAtFirst}>
      <MenuTrigger render={<button type="button" aria-label={`${label}: ${now}`} className={OPTION} />}>
        {label}
        <OptionValue>
          {ofNow}
          {now}
        </OptionValue>
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-52">
        {noteTitle !== undefined && <p className="px-2 pt-1 text-end text-xs text-muted-foreground">{noteTitle}</p>}
        <MenuRadioGroup value={value ?? ""} onValueChange={(id: Id) => onChoose(id)}>
          {options.map(({ id, name, note }) => (
            <MenuRadioItem key={id} value={id} closeOnClick className="min-h-10">
              <span className="flex w-full items-center gap-2">
                {markOf?.(id)}
                <span className="flex-1">{name}</span>
                {note !== undefined && <span className="text-xs text-warning-foreground">{note}</span>}
                {id === usual && <span className="text-xs text-faint-foreground">Default</span>}
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
    {said !== undefined && <p className="-mt-1 px-3.5 pb-2 text-sm text-pretty text-warning-foreground">{said}</p>}
  </div>
);
