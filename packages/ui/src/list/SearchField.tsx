import { SearchIcon, XIcon } from "lucide-react";
import { useRef } from "react";
import type { ReactNode, Ref } from "react";

import { Button } from "#/base/button.tsx";
import { STEP } from "#/base/stepAlong.ts";

interface SearchFieldProps {
  /** "Search pull requests" */
  readonly label: string;
  readonly value: string;
  readonly onChange: (words: string) => void;
  readonly onEnter?: (() => void) | undefined;
  /** At its end while it is empty: the keys that lead there. */
  readonly hint?: ReactNode;
  readonly ref?: Ref<HTMLInputElement>;
}

/** Over a long list, with the words that it is searched for. */
export function SearchField({ label, value, onChange, onEnter, hint, ref }: SearchFieldProps) {
  const around = useRef<HTMLLabelElement>(null);
  return (
    <label
      {...STEP}
      ref={around}
      className="flex h-9 min-w-0 cursor-text items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-sm shadow-xs/5 ring-ring/24 has-focus-visible:border-ring has-focus-visible:ring-[3px] max-md:h-11 max-md:text-base dark:bg-input/32"
    >
      <SearchIcon aria-hidden className="size-4 shrink-0 text-faint-foreground" />
      <input
        ref={ref}
        type="text"
        aria-label={label}
        placeholder={label}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className="h-full min-w-0 flex-1 bg-transparent outline-none placeholder:text-placeholder"
        value={value}
        onChange={({ currentTarget }) => {
          onChange(currentTarget.value);
        }}
        onKeyDown={({ key, nativeEvent }) => {
          if (key === "Enter" && !nativeEvent.isComposing) {
            onEnter?.();
          }
        }}
      />
      {value === "" ? (
        hint
      ) : (
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            around.current?.querySelector("input")?.focus();
          }}
        >
          <XIcon className="size-3" />
        </Button>
      )}
    </label>
  );
}
