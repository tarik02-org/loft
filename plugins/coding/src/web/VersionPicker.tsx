import { cn } from "@loft/ui/utils";
import { Button } from "@loft/ui/button";
import { Menu, MenuGroup, MenuItem, MenuPopup, MenuSearchInput, MenuSeparator, MenuTrigger } from "@loft/ui/menu";
import { CheckIcon, ChevronDownIcon, GitCompareArrowsIcon, HistoryIcon, LayersIcon } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";

import { usePushes } from "../client/coding.ts";
import type { Versions } from "../client/versions.ts";
import { shortCommit } from "../contract/Forge.ts";
import type { Pull, Push } from "../contract/Forge.ts";
import { Ago } from "./presentation.tsx";

const ALL = "All changes";
const SINCE = "Since I last looked";

type Numbered = Push & { readonly number: number };

interface VersionPickerProps extends Pick<Versions, "selected" | "choose"> {
  readonly pull: Pull;
  readonly news: ReactNode;
  readonly previous: string | undefined;
}

export function VersionPicker({ pull, previous, news, selected, choose }: VersionPickerProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [comparing, setComparing] = useState(false);
  const [first, setFirst] = useState<Numbered>();
  const { data, isFetching, error } = usePushes(pull, open);
  const label = selected?.label ?? ALL;
  const search = text.trim().toLowerCase();
  const pushes = data
    ?.map((one, index) => ({ ...one, number: index + 1 }))
    .toReversed()
    .filter(({ title, after }) => `${title} ${after}`.toLowerCase().includes(search));

  const pick = (push: Numbered) => {
    if (!comparing) {
      choose({ label: `Push ${push.number}`, range: { before: push.before, after: push.after } });
    } else if (first === undefined) {
      setFirst(push);
      setText("");
    } else {
      const [from, to] = first.number < push.number ? [first, push] : [push, first];
      choose({ label: `Push ${from.number} → ${to.number}`, range: { before: from.after, after: to.after } });
    }
  };

  return (
    <div className="@container/versions flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-2 py-1 text-xs">
      <Menu
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          setText("");
          setComparing(false);
          setFirst(undefined);
        }}
      >
        <MenuTrigger
          render={<Button size="xs" variant="ghost" className="min-w-0 shrink max-md:h-10 max-md:text-sm" />}
          aria-label={`Changes from ${label}`}
        >
          <GitCompareArrowsIcon />
          <span className="truncate">{label}</span>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="start" className="w-80 [&_[data-slot=menu-item]]:max-md:min-h-11">
          <MenuItem
            onClick={() => {
              choose(undefined);
            }}
          >
            <LayersIcon />
            {ALL}
            {!selected && <CheckIcon className="ms-auto" />}
          </MenuItem>
          <MenuItem
            disabled={previous === undefined}
            onClick={() => {
              if (previous !== undefined) {
                choose({ label: SINCE, range: { before: previous, after: pull.commit } });
              }
            }}
          >
            <HistoryIcon />
            {SINCE}
            {label === SINCE && <CheckIcon className="ms-auto" />}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            closeOnClick={false}
            disabled={(data?.length ?? 0) < 2}
            onClick={() => {
              setComparing(!comparing);
              setFirst(undefined);
            }}
          >
            <GitCompareArrowsIcon />
            {comparing ? "Choose one push" : "Compare two pushes"}
          </MenuItem>
          <MenuSearchInput
            aria-label="Search pushes"
            placeholder="Search pushes"
            busy={isFetching}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
          {error !== null && <p className="px-2 py-1.5 text-xs text-error-foreground">{error.message}</p>}
          {pushes?.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No pushes</p>}
          {pushes !== undefined && pushes.length > 0 && (
            <MenuGroup
              heading={
                !comparing
                  ? "One push"
                  : first === undefined
                    ? "Choose the first push"
                    : `Compare ${shortCommit(first.after)} with…`
              }
            >
              {pushes.map((push) => (
                <MenuItem
                  key={push.number}
                  disabled={first?.number === push.number}
                  closeOnClick={!comparing || first !== undefined}
                  onClick={() => {
                    pick(push);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{push.title}</span>
                  <span className="text-xs text-muted-foreground">
                    <Ago at={push.at} />
                  </span>
                  <code className="text-xs">{shortCommit(push.after)}</code>
                </MenuItem>
              ))}
            </MenuGroup>
          )}
        </MenuPopup>
      </Menu>
      {news !== undefined && (
        <div role="status" className="ms-auto shrink-0">
          {news}
        </div>
      )}
      <code className={cn("shrink-0 pe-1 text-muted-foreground", news !== undefined && "@max-[30rem]/versions:hidden")}>
        {selected !== undefined && `${shortCommit(selected.range.before)} → `}
        {shortCommit(selected?.range.after ?? pull.commit)}
      </code>
    </div>
  );
}
