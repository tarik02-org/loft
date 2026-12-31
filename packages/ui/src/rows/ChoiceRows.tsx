import { showHidden } from "@loft/domain/hiddenText";
import { Badge } from "#/base/badge.tsx";
import { cn } from "#/base/utils.ts";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";

/** The key that chooses it, for who has keys. */
export const Numbered = ({ n }: { readonly n: number }) => (
  <kbd
    aria-hidden
    className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm bg-current/12 font-sans text-[0.6875rem] font-medium pointer-coarse:hidden"
  >
    <span className="text-current">{n}</span>
  </kbd>
);

interface ChoiceOption {
  readonly id: string;
  readonly label: string;
  /** What it means. */
  readonly says?: string | undefined;
  /** Whether the one who asks would take it. */
  readonly isPreferred?: boolean;
}

interface ChoiceRowsProps {
  readonly label: string;
  readonly options: ReadonlyArray<ChoiceOption>;
  readonly several: boolean;
  readonly selected: ReadonlyArray<string>;
  /** Whether numbers choose among these. */
  readonly isNumbered: boolean;
  readonly onChoose: (id: string) => void;
  /** Below them, as one more. */
  readonly children?: ReactNode;
}

/** What a row of a choice looks like, also of one that is written. */
export const choiceRow = (isChosen: boolean): string =>
  cn(
    "flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-start outline-none max-md:py-3 focus-visible:ring-2 focus-visible:ring-ring",
    isChosen ? "border-primary/50 bg-primary/8" : "border-border/70 hover:bg-accent/50",
  );

/** Choices below each other, each with what it means. Enter sends the card as it is, and does not choose. */
export const ChoiceRows = ({ label, options, several, selected, isNumbered, onChoose, children }: ChoiceRowsProps) => (
  <div role={several ? "group" : "radiogroup"} aria-label={label} className="grid gap-1.5">
    {options.map(({ id, label: name, says, isPreferred = false }, index) => {
      const isChosen = selected.includes(id);
      return (
        <button
          key={id}
          type="button"
          role={several ? "checkbox" : "radio"}
          aria-checked={isChosen}
          className={cn(choiceRow(isChosen), "cursor-pointer")}
          onClick={() => {
            onChoose(id);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        >
          <ChoiceMark n={isNumbered ? index + 1 : undefined} isChosen={isChosen} />
          <span className="min-w-0 flex-1 wrap-anywhere">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 leading-5">
              {showHidden(name)}
              {isPreferred && (
                <Badge size="sm" variant="info">
                  Recommended
                </Badge>
              )}
            </span>
            {says !== undefined && <span className="block text-muted-foreground">{showHidden(says)}</span>}
          </span>
        </button>
      );
    })}
    {children}
  </div>
);

/** Before a choice: that it is chosen, or else its number. */
export const ChoiceMark = ({ n, isChosen }: { readonly n: number | undefined; readonly isChosen: boolean }) => (
  <span aria-hidden className="flex h-5 w-4 shrink-0 items-center justify-center">
    {isChosen ? (
      <CheckIcon className="size-4 text-primary" />
    ) : n === undefined || n > 9 ? (
      <span className="size-3 rounded-full border border-input max-md:size-4 max-md:border-faint-foreground" />
    ) : (
      <Numbered n={n} />
    )}
  </span>
);
