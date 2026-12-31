import { tidied } from "@loft/ui/ContextMenu";
import type { MenuAction, MenuEntry } from "@loft/ui/ContextMenu";
import { Sheet, SHEET_ROW } from "@loft/ui/Sheet";
import { cn } from "@loft/ui/utils";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

/** A button for what is done most, of which some stand beside each other. */
export const QUICK =
  "flex h-15 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-(--control-radius) bg-secondary text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent [&>svg]:size-5";

interface EntriesProps {
  readonly onClose: () => void;
  /** What it is of. */
  readonly title: string;
  readonly entries: ReadonlyArray<MenuEntry>;
  /** What is done most, above all else. */
  readonly quick?: ReadonlyArray<MenuAction>;
  /** What there is to know of it, below its title. */
  readonly above?: ReactNode;
  /** Below the entries. */
  readonly children?: ReactNode;
}

/** What a menu has, for a thumb. What is behind an entry takes the place of the others. */
export const MenuSheet = ({ open, ...entries }: EntriesProps & { readonly open: boolean }) => (
  <Sheet
    open={open}
    label={entries.title}
    onOpenChange={(isOpen) => {
      if (!isOpen) {
        entries.onClose();
      }
    }}
  >
    <Entries {...entries} />
  </Sheet>
);

function Entries({ onClose, title, entries, quick, above, children }: EntriesProps) {
  const [behind, setBehind] = useState<string>();
  const all = tidied(entries);
  const inside = all.flatMap((entry) =>
    entry !== "separator" && "items" in entry && entry.label === behind ? entry.items : [],
  );
  const run = ({ onSelect }: MenuAction) => {
    onClose();
    onSelect();
  };
  return (
    <>
      {behind === undefined ? (
        <h2 className="truncate px-5 pb-2 text-lg font-semibold">{title}</h2>
      ) : (
        <div className="px-2 pb-1">
          <button
            type="button"
            className={cn(SHEET_ROW, "font-semibold")}
            onClick={() => {
              setBehind(undefined);
            }}
          >
            <ChevronLeftIcon aria-hidden />
            {behind}
          </button>
        </div>
      )}
      {behind === undefined && above}
      {behind === undefined && quick !== undefined && quick.length > 0 && (
        <div className="flex gap-1.5 px-3 pb-2">
          {quick.map((action) => {
            const { label, icon: Icon } = action;
            return (
              <button
                key={label}
                type="button"
                className={QUICK}
                onClick={() => {
                  run(action);
                }}
              >
                {Icon !== undefined && <Icon />}
                {label}
              </button>
            );
          })}
        </div>
      )}
      <div className="px-2">
        {(behind === undefined ? all : inside).map((entry, index, shown) => {
          if (entry === "separator") {
            return <hr key={`separator ${shown.length - index}`} className="mx-3 my-1.5 border-edge" />;
          }
          const { label, icon: Icon } = entry;
          if ("items" in entry) {
            return (
              <button
                key={label}
                type="button"
                className={SHEET_ROW}
                onClick={() => {
                  setBehind(label);
                }}
              >
                {Icon !== undefined && <Icon />}
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <ChevronRightIcon aria-hidden />
              </button>
            );
          }
          const { detail, destructive = false, disabled = false, isChecked } = entry;
          return (
            <button
              key={label}
              type="button"
              disabled={disabled}
              {...(isChecked === undefined ? {} : { role: "checkbox", "aria-checked": isChecked })}
              className={cn(SHEET_ROW, destructive && "text-destructive-foreground [&>svg]:text-current")}
              onClick={() => {
                run(entry);
              }}
            >
              {Icon !== undefined && <Icon />}
              <span className="min-w-0 flex-1 truncate">{label}</span>
              {detail !== undefined && (
                <span className="shrink-0 text-sm text-faint-foreground tabular-nums">{detail}</span>
              )}
              {isChecked === true && <CheckIcon aria-hidden />}
            </button>
          );
        })}
        {behind === undefined && children}
      </div>
    </>
  );
}
