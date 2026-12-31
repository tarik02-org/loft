import { useStart } from "@loft/plugin/client/start";
import { orTell, tell } from "@loft/plugin/client/tell";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuSearchInput, MenuTrigger } from "@loft/ui/menu";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as Effect from "effect/Effect";
import { ChevronDownIcon, TagIcon, UserPlusIcon, UserRoundCheckIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import {
  SEARCH_PAUSE_MILLISECONDS,
  useBranchesThere,
  useForgeOf,
  useLabels,
  usePeople,
  useUpdate,
} from "../client/coding.ts";
import type { Issue, ItemChange, ItemRef, Label, Person, Pull } from "../contract/Forge.ts";
import { LabelChip, PersonLabel } from "./presentation.tsx";

/** What a search has open, and what is written in it. */
function useSearching() {
  const [isOpen, setIsOpen] = useState(false);
  const [text, setText] = useState("");
  return {
    isOpen,
    text,
    setText,
    settled: useSettledDown(text.trim(), SEARCH_PAUSE_MILLISECONDS),
    onOpenChange: (next: boolean) => {
      setIsOpen(next);
      setText("");
    },
  };
}
type Searching = ReturnType<typeof useSearching>;

interface SearchedMenuProps {
  readonly searching: Searching;
  readonly trigger: ReactNode;
  readonly label: string;
  readonly isBusy: boolean;
  readonly error: Error | null;
  /** Whether it is known that there is nothing. */
  readonly isEmpty: boolean;
  readonly children: ReactNode;
}

const SearchedMenu = ({ searching, trigger, label, isBusy, error, isEmpty, children }: SearchedMenuProps) => (
  <Menu open={searching.isOpen} onOpenChange={searching.onOpenChange}>
    {trigger}
    <MenuPopup align="start" className="max-h-80 w-64">
      <MenuSearchInput
        autoFocus
        aria-label={label}
        placeholder={label}
        value={searching.text}
        busy={isBusy}
        onChange={({ target }) => {
          searching.setText(target.value);
        }}
      />
      {error !== null && <p className="px-2 py-1.5 text-xs text-error-foreground">{error.message}</p>}
      {isEmpty && <p className="px-2 py-1.5 text-xs text-muted-foreground">No results</p>}
      {children}
    </MenuPopup>
  </Menu>
);

const AddButton = ({ label, icon: Icon }: { readonly label: string; readonly icon: LucideIcon }) => (
  <Tip says={label}>
    <MenuTrigger render={<Button size="icon-xs" variant="ghost-muted" className="max-md:size-10" />} aria-label={label}>
      <Icon />
    </MenuTrigger>
  </Tip>
);

/** Turns names on and off, each at once. What was pressed is shown as such until the host has it. */
function useTurning(ref: ItemRef, what: "labels" | "assignees" | "reviewers") {
  const update = useUpdate();
  const start = useStart();
  const [pressed, setPressed] = useState<ReadonlyMap<string, boolean>>(new Map());
  return {
    isOn: (name: string, isNow: boolean) => pressed.get(name) ?? isNow,
    turn: (name: string, isOn: boolean) => {
      setPressed((all) => new Map(all).set(name, isOn));
      const change: ItemChange = { [what]: isOn ? { add: [name], remove: [] } : { add: [], remove: [name] } };
      start(
        update.run({ ref, change }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              setPressed((all) => new Map([...all].filter(([one]) => one !== name)));
            }),
          ),
          orTell(`Couldn't change the ${what}`),
        ),
      );
    },
  };
}

const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

interface PeoplePickerProps {
  readonly of: Pick<Pull | Issue, "ref" | "author">;
  readonly what: "assignees" | "reviewers";
  /** Who it is now. */
  readonly now: ReadonlyArray<Person>;
}

/** Whom something is given to, or who is asked to review it. */
export function PeoplePicker({ of: { ref, author }, what, now }: PeoplePickerProps) {
  const searching = useSearching();
  const { account } = useForgeOf(ref);
  const { data, isFetching, error } = usePeople(ref, searching.settled, searching.isOpen);
  const { isOn, turn } = useTurning(ref, what);
  // Nobody is asked to review their own.
  const mayBe = ({ login }: Person) => what === "assignees" || author === null || !same(login, author.login);
  const isNow = (login: string) => now.some((person) => same(person.login, login));
  const isFirst = searching.text === "";
  const others = (data ?? []).map(({ person }) => person).filter((person) => mayBe(person));
  const me = account === undefined ? undefined : others.find(({ login }) => same(login, account.person.login));
  const all = isFirst
    ? [
        ...now,
        ...(me === undefined || isNow(me.login) ? [] : [me]),
        ...others.filter((one) => one !== me && !isNow(one.login)),
      ]
    : others;
  const label = what === "assignees" ? "Change assignees" : "Ask for a review";
  return (
    <SearchedMenu
      searching={searching}
      trigger={<AddButton label={label} icon={what === "assignees" ? UserPlusIcon : UserRoundCheckIcon} />}
      label="Search people"
      isBusy={isFetching}
      error={error}
      isEmpty={data !== undefined && all.length === 0}
    >
      {all.map((person) => (
        <MenuCheckboxItem
          key={person.login}
          closeOnClick={false}
          checked={isOn(person.login, isNow(person.login))}
          onCheckedChange={(next) => {
            turn(person.login, next);
          }}
        >
          <PersonLabel person={person} />
        </MenuCheckboxItem>
      ))}
    </SearchedMenu>
  );
}

export function LabelPicker({ of, now }: { readonly of: ItemRef; readonly now: ReadonlyArray<Label> }) {
  const searching = useSearching();
  const { data, isFetching, error } = useLabels(of, searching.isOpen);
  const { isOn, turn } = useTurning(of, "labels");
  const text = searching.text.trim();
  const isNow = (name: string) => now.some((label) => same(label.name, name));
  const known = [...now, ...(data ?? []).filter(({ name }) => !isNow(name))];
  const found = known.filter(({ name }) => name.toLowerCase().includes(text.toLowerCase()));
  // Where any word is a label, so is this one.
  const isNew = data === null && text !== "" && !known.some(({ name }) => same(name, text));
  return (
    <SearchedMenu
      searching={searching}
      trigger={<AddButton label="Change labels" icon={TagIcon} />}
      label={data === null ? "Search or add" : "Search labels"}
      isBusy={isFetching}
      error={error}
      isEmpty={data !== undefined && found.length === 0 && !isNew}
    >
      {isNew && (
        <MenuItem
          closeOnClick={false}
          onClick={() => {
            turn(text, true);
            searching.setText("");
          }}
        >
          Add “{text}”
        </MenuItem>
      )}
      {found.map((label) => (
        <MenuCheckboxItem
          key={label.name}
          closeOnClick={false}
          checked={isOn(label.name, isNow(label.name))}
          onCheckedChange={(next) => {
            turn(label.name, next);
          }}
        >
          <LabelChip label={label} />
        </MenuCheckboxItem>
      ))}
    </SearchedMenu>
  );
}

/** The branch that it goes into, for another one to be chosen. */
export function BasePicker({ pull: { ref, base, head, commit } }: { readonly pull: Pull }) {
  const searching = useSearching();
  const { data, isFetching, error } = useBranchesThere(ref, searching.settled, searching.isOpen);
  const update = useUpdate();
  const start = useStart();
  const others = (data ?? []).filter((name) => name !== base && name !== head);
  const go = (to: string) => {
    const back = update.run({ ref, change: { base } }).pipe(orTell("Couldn't change the base branch back"));
    start(
      update
        .run({ ref, change: { base: to }, was: { commit } })
        .pipe(
          tell({ says: `Goes into ${to} now`, action: { name: "Undo", run: back } }),
          orTell("Couldn't change the base branch"),
        ),
    );
  };
  return (
    <SearchedMenu
      searching={searching}
      trigger={
        <MenuTrigger
          render={
            <Button
              size="xs"
              variant="ghost-muted"
              className="-mx-1 h-5 min-w-0 px-1 font-mono max-md:h-8 max-md:text-xs"
            />
          }
          aria-label={`Base branch, ${base}`}
          disabled={update.isPending}
        >
          <span className="min-w-0 truncate">{base}</span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
        </MenuTrigger>
      }
      label="Search branches"
      isBusy={isFetching}
      error={error}
      isEmpty={data !== undefined && others.length === 0}
    >
      {others.map((name) => (
        <MenuItem
          key={name}
          onClick={() => {
            go(name);
          }}
        >
          <span className="min-w-0 truncate font-mono text-xs">{name}</span>
        </MenuItem>
      ))}
    </SearchedMenu>
  );
}
