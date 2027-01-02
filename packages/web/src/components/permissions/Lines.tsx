import { useCredentials, useEnvironments, useTemplates } from "@loft/client/queries/lists";
import { keyOfThing, thingInWords, thingsToAdd } from "@loft/client/settings/lines";
import type { ToolSet } from "@loft/client/settings/lines";
import { WORDS } from "@loft/domain/accessWords";
import { showHidden } from "@loft/domain/hiddenText";
import { Word } from "@loft/domain/Permission";
import type { Line, Thing } from "@loft/domain/Permission";
import { SearchField, SearchGroup, SearchGroupLabel, SearchList, SearchRow, SearchRows } from "@loft/ui/SearchList";
import { Button } from "@loft/ui/button";
import { FieldGroup } from "@loft/ui/fields";
import { MenuSearchInput } from "@loft/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { Select } from "@loft/ui/select";
import { bringsKeyboard } from "@loft/ui/useIsPhone";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import type { ReactElement } from "react";

import { useNamedThings } from "#/components/permissions/useNamedThings.ts";
import { useToolSets } from "#/components/permissions/useToolSets.ts";

const isCommands = (thing: Thing) => thing._tag === "Own" && thing.what === "commands";

const Spoken = ({ thing, sets }: { readonly thing: Thing; readonly sets: ReadonlyArray<ToolSet> }) => {
  const { what, kind } = thingInWords(thing, sets);
  return (
    <span className="min-w-0 flex-1">
      <span className="block wrap-anywhere">{showHidden(what)}</span>
      <span className="block truncate text-xs text-muted-foreground">{kind}</span>
    </span>
  );
};

/** Lines that nobody can change. */
export function LinesShown({ lines }: { readonly lines: ReadonlyArray<Line> }) {
  const sets = useToolSets(false);
  const named = useNamedThings(lines.map(({ thing }) => thing));
  return lines.length === 0 ? (
    <p className="text-muted-foreground">Follows your policies.</p>
  ) : (
    <ul className="grid gap-2">
      {lines.map(({ thing, word }, index) => (
        <li key={keyOfThing(thing)} className="flex items-center gap-2">
          <Spoken thing={named[index] ?? thing} sets={sets} />
          <span className="shrink-0 text-muted-foreground">{WORDS[word]}</span>
        </li>
      ))}
    </ul>
  );
}

interface LineControlsProps {
  readonly line: Line;
  /** The thing, in words. */
  readonly what: string;
  readonly onSay: (word: Word) => void;
  readonly onRemove: () => void;
}

/** The word of a line, and the way to be rid of it. */
export const LineControls = ({ line: { thing, word }, what, onSay, onRemove }: LineControlsProps) => (
  <>
    <Select
      aria-label={what}
      className="w-36 shrink-0"
      value={word}
      options={Word.literals
        .filter((one) => one !== "sandbox" || isCommands(thing))
        .map((one) => [one, WORDS[one]] as const)}
      onChange={onSay}
    />
    <Button size="icon-xs" variant="ghost-muted" aria-label={`Remove ${what}`} onClick={onRemove}>
      <XIcon />
    </Button>
  </>
);

interface AddLineProps extends Pick<ThingListProps, "spokenOf" | "likely" | "onPick"> {
  readonly button: ReactElement;
  readonly align: "start" | "end";
}

export function AddLine({ button, align, onPick, ...list }: AddLineProps) {
  const [isAdding, setIsAdding] = useState(false);
  return (
    <Popover open={isAdding} onOpenChange={setIsAdding}>
      <PopoverTrigger render={button}>
        <PlusIcon />
        Add a rule
      </PopoverTrigger>
      <PopoverPopup padding="none" width="md" align={align} side="bottom">
        <ThingList
          {...list}
          onPick={(thing) => {
            setIsAdding(false);
            onPick(thing);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

interface LinesFieldProps {
  readonly value: ReadonlyArray<Line>;
  readonly onChange: (lines: ReadonlyArray<Line>) => void;
}

/** What agents may do, line by line. */
export function LinesField({ value, onChange }: LinesFieldProps) {
  const sets = useToolSets(false);
  const named = useNamedThings(value.map(({ thing }) => thing));
  return (
    <FieldGroup label="Rules">
      <div className="grid gap-2">
        {value.map((line, index) => (
          <div key={keyOfThing(line.thing)} className="flex items-center gap-2 text-sm">
            <Spoken thing={named[index] ?? line.thing} sets={sets} />
            <LineControls
              line={line}
              what={thingInWords(named[index] ?? line.thing, sets).what}
              onSay={(word) => {
                onChange(value.with(index, { ...line, word }));
              }}
              onRemove={() => {
                onChange(value.toSpliced(index, 1));
              }}
            />
          </div>
        ))}
        <AddLine
          button={<Button size="sm" variant="outline" className="justify-self-start" />}
          align="start"
          spokenOf={value.map(({ thing }) => thing)}
          onPick={(thing) => {
            onChange([...value, { thing, word: "ask" }]);
          }}
        />
      </div>
    </FieldGroup>
  );
}

interface ThingListProps {
  readonly spokenOf: ReadonlyArray<Thing>;
  /** What comes first, as agents are likely to ask for it. */
  readonly likely?: ReadonlyArray<Thing>;
  readonly onPick: (thing: Thing) => void;
}

const NONE: ReadonlyArray<Thing> = [];

/** All that a line can speak of, with a search. */
function ThingList({ spokenOf, likely = NONE, onPick }: ThingListProps) {
  const sets = useToolSets(true);
  const known = {
    sets,
    environments: useEnvironments(),
    templates: useTemplates(),
    credentials: useCredentials(),
    likely,
  };
  const [query, setQuery] = useState("");
  const groups = thingsToAdd(known, query, spokenOf);
  return (
    <SearchList items={groups.flatMap(({ things }) => things.map(keyOfThing))} words={query} onWords={setQuery}>
      <MenuSearchInput
        render={<SearchField />}
        // On a phone it would bring the keyboard over what there is.
        autoFocus={!bringsKeyboard()}
        aria-label="Search what the rule is about"
        placeholder="A tool, a server, a credential…"
      />
      <SearchRows aria-label="What the rule is about" className="max-h-72 overflow-y-auto p-1">
        {groups.map(({ heading, areOfMany, things }) => (
          <SearchGroup key={heading}>
            <SearchGroupLabel className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
              {heading}
            </SearchGroupLabel>
            {things.map((thing) => {
              const { what, kind } = thingInWords(thing, sets);
              return (
                <SearchRow
                  key={keyOfThing(thing)}
                  value={keyOfThing(thing)}
                  className="flex min-h-8 cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-sm data-highlighted:bg-accent max-md:min-h-11 max-md:text-base"
                  onClick={() => {
                    onPick(thing);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{showHidden(what)}</span>
                  {areOfMany === true && (
                    <span className="max-w-1/2 shrink-0 truncate text-xs text-muted-foreground">{kind}</span>
                  )}
                </SearchRow>
              );
            })}
          </SearchGroup>
        ))}
        {groups.length === 0 && <p className="px-2 py-6 text-center text-sm text-muted-foreground">No results</p>}
      </SearchRows>
    </SearchList>
  );
}
