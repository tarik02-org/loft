import { shortPath } from "@loft/client/files/folders";
import { folderRows, folderToLookIn, readTyped } from "@loft/client/folders/folderBrowsing";
import { useLookedInFolder } from "@loft/client/queries/folders";
import { useEnvironment } from "@loft/client/queries/together";
import type { PathFieldProps } from "@loft/plugin/kit/PathField";
import { SEARCH_ROW, SearchField, SearchLine, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Input } from "@loft/ui/input";
import { Label } from "@loft/ui/label";
import { cn } from "@loft/ui/utils";
import { FolderIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { flushSync } from "react-dom";

import { keepFocus } from "#/components/folders/browserParts.tsx";

/** Typing then replaces the last part only. */
const markName = (input: HTMLInputElement) => {
  input.setSelectionRange(input.value.lastIndexOf("/") + 1, input.value.length);
};

/** The path of something new in an environment: it is typed, with what is there offered as where a folder is chosen. */
export function PathField({
  environmentId,
  label,
  folder,
  home,
  value,
  name,
  disabled = false,
  onChange,
  ref,
}: PathFieldProps) {
  const id = useId();
  const { canBeAsked } = useEnvironment(environmentId);
  /** What somebody has typed, without a name that they did not. Nothing while nobody types. */
  const [sought, setSought] = useState<string>();
  const [highlighted, setHighlighted] = useState<string>();
  const own = useRef<HTMLInputElement>(null);
  const typed = readTyped(sought ?? "");
  const asked = sought === undefined || !canBeAsked ? undefined : folderToLookIn(folder, typed);
  const { data, isPlaceholderData } = useLookedInFolder(environmentId, asked, canBeAsked);
  const there = asked === undefined ? undefined : data;
  const rows = folderRows({ known: [], there, typed, isStart: false, leaveOut: [] }).there.filter(
    // Nothing new is put into a checkout.
    ({ isRepository }) => !isRepository,
  );
  const gone = rows.find(({ path }) => path === highlighted);
  const missing =
    there === undefined || there.problem === null || isPlaceholderData
      ? undefined
      : there.canBeMade
        ? `Creates ${shortPath(there.path, home)}`
        : there.problem;
  const isOffering = rows.length > 0 || missing !== undefined;

  const goInto = (path: string) => {
    const into = `${shortPath(path, home).replace(/\/$/, "")}/`;
    flushSync(() => {
      onChange(`${into}${name}`);
      setSought(into);
    });
    if (own.current !== null) {
      markName(own.current);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement> & { readonly preventBaseUIHandler?: () => void }) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    const row = gone ?? (typed.words.trim() === "" ? undefined : rows[0]);
    const isSent = event.metaKey || event.ctrlKey;
    if (event.key === "Enter" && (isSent || gone === undefined)) {
      event.preventDefault();
      event.stopPropagation();
      event.preventBaseUIHandler?.();
      event.currentTarget.form?.requestSubmit();
    } else if (event.key === "Escape" && isOffering) {
      event.preventDefault();
      event.stopPropagation();
      event.preventBaseUIHandler?.();
      setSought(undefined);
    } else if (event.key === "Tab" && !event.shiftKey && row !== undefined && !isPlaceholderData) {
      event.preventDefault();
      goInto(row.path);
    }
  };

  return (
    <div className="relative grid min-w-0 gap-1.5">
      <SearchList
        items={rows.map(({ path }) => path)}
        words={value}
        highlightsFirst={false}
        onHighlighted={setHighlighted}
        onWords={(next) => {
          onChange(next);
          setSought(next);
        }}
      >
        {isOffering && (
          <div className="absolute inset-x-0 bottom-full z-10 mb-3 flex max-h-56 flex-col rounded-md border bg-popover shadow-md">
            {rows.length > 0 && (
              <SearchRows aria-label="Folders there" className="min-h-0 overflow-y-auto p-1">
                {rows.map((row) => (
                  <SearchRow
                    key={row.path}
                    value={row.path}
                    className={cn(SEARCH_ROW, isPlaceholderData && "opacity-60")}
                    onMouseDown={keepFocus}
                    onClick={() => {
                      if (!isPlaceholderData) {
                        goInto(row.path);
                      }
                    }}
                  >
                    <FolderIcon aria-hidden className="size-4 shrink-0 text-icon-muted" />
                    <span className="min-w-0 flex-1 truncate">{row.name}</span>
                  </SearchRow>
                ))}
              </SearchRows>
            )}
            {missing !== undefined && <SearchLine>{missing}</SearchLine>}
          </div>
        )}
        <Label htmlFor={id}>{label}</Label>
        <Input
          ref={(input) => {
            own.current = input;
            if (typeof ref === "function") {
              return ref(input);
            }
            if (ref) {
              ref.current = input;
            }
            return undefined;
          }}
          id={id}
          size="sm"
          render={<SearchField />}
          value={value}
          disabled={disabled}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onFocus={(event) => {
            markName(event.currentTarget);
          }}
          onBlur={() => {
            setSought(undefined);
            if (value.endsWith("/")) {
              onChange(`${value}${name}`);
            }
          }}
          onKeyDown={onKeyDown}
        />
      </SearchList>
    </div>
  );
}
