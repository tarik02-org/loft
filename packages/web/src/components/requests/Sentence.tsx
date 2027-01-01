import { calledServer } from "@loft/client/connection/serverTitles";
import { HOW_LONG } from "@loft/client/requests/longer";
import { BUILT_IN } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { SwitchField } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Note } from "@loft/ui/notes";
import type { LongerState } from "@loft/client/answering/useLonger";
import { thingsInSentence } from "@loft/domain/accessWords";
import { showHidden } from "@loft/domain/hiddenText";
import {
  Menu,
  MenuPopup,
  MenuGroup,
  MenuSeparator,
  MenuFilter,
  MenuFilterInput,
  MenuSearchInput,
  MenuList,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "@loft/ui/menu";
import { Sheet, SHEET_ROW } from "@loft/ui/Sheet";
import * as SearchWords from "@loft/utils/SearchWords";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Fragment, useContext, useState } from "react";

import { ThumbContext } from "#/components/requests/ThumbContext.ts";

const keyOf = (id: LevelId) => `level:${id}`;
const isBuiltIn = (id: LevelId) => BUILT_IN.some((one) => one.id === id);

const NONE = [] as const;

type Choice<Id> = readonly [id: Id, words: string, level?: LevelId];

interface PressedProps<Id extends string> {
  readonly label: string;
  readonly value: Id;
  readonly options: ReadonlyArray<Choice<Id>>;
  readonly groups?: ReadonlyArray<{ readonly heading: string; readonly options: ReadonlyArray<Choice<Id>> }>;
  readonly selected?: string | undefined;
  readonly onChange: (value: Id) => void;
}

const UNDERLINED = "underline decoration-muted-foreground/60 decoration-dotted underline-offset-4";
// Padding of what is inline makes room for a finger, and does not move the lines.
const PRESSED =
  "cursor-pointer rounded-sm py-1 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent max-md:py-3 pointer-coarse:py-3";

const row = ([, text, level]: Choice<string>) => (
  <span className="flex min-w-0 flex-1 items-center gap-2 wrap-anywhere">
    {level !== undefined && <LevelIcon level={level} />}
    {showHidden(text)}
  </span>
);

/** Words of a sentence that can be pressed for others. They stay text, and wrap as text does. */
function Pressed<Id extends string>({ label, value, options, groups = NONE, selected, onChange }: PressedProps<Id>) {
  const isByThumb = useContext(ThumbContext);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const sections = [{ heading: undefined, options }, ...groups];
  const all = sections.flatMap((section) => section.options);
  const searchable = groups.length > 0 && all.length > 10;
  const search = SearchWords.of(query);
  const shown = sections
    .map(({ heading, options: rows }) => ({
      heading,
      rows: rows.filter(([, text]) => !searchable || SearchWords.areIn(text, search)),
    }))
    .filter(({ rows }) => rows.length > 0);
  const said = showHidden(selected ?? all.find(([id]) => id === value)?.[1] ?? "").split(" ");
  const empty = shown.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">No matches</p>;
  const words = (
    <>
      <span className={UNDERLINED}>
        {said.slice(0, -1).join(" ")}
        {said.length > 1 && " "}
      </span>
      <span className="inline-block max-w-full align-bottom wrap-anywhere">
        <span className={UNDERLINED}>{said.at(-1)}</span>
        <ChevronDownIcon aria-hidden className="ms-0.5 inline size-3 align-[-0.1em] text-muted-foreground" />
      </span>
    </>
  );
  if (all.length < 2) {
    return <span className="font-medium">{said.join(" ")}</span>;
  }
  if (isByThumb) {
    const open = () => {
      setQuery("");
      setIsOpen(true);
    };
    return (
      <>
        <span
          role="button"
          tabIndex={0}
          aria-label={`${label}: ${said.join(" ")}`}
          aria-haspopup="dialog"
          className={PRESSED}
          onClick={open}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              open();
            }
          }}
        >
          {words}
        </span>
        <Sheet open={isOpen} onOpenChange={setIsOpen} label={label}>
          <div className="px-2">
            {searchable && (
              <MenuSearchInput
                aria-label="Search places and levels"
                placeholder="Search places and levels"
                value={query}
                onChange={(event) => {
                  setQuery(event.currentTarget.value);
                }}
              />
            )}
            {empty}
            {shown.map(({ heading, rows }, index) => (
              <Fragment key={heading ?? label}>
                {index > 0 && <div className="mx-3 my-1 border-t" />}
                {heading !== undefined && (
                  <p className="px-3 pt-2 text-sm font-medium text-muted-foreground">{heading}</p>
                )}
                {rows.map((option) => (
                  <button
                    key={option[0]}
                    type="button"
                    className={SHEET_ROW}
                    onClick={() => {
                      onChange(option[0]);
                      setIsOpen(false);
                    }}
                  >
                    {row(option)}
                    {option[0] === value && <CheckIcon />}
                  </button>
                ))}
              </Fragment>
            ))}
          </div>
        </Sheet>
      </>
    );
  }
  const items = (
    <MenuRadioGroup
      value={value}
      onValueChange={(next: Id) => {
        onChange(next);
      }}
    >
      {empty}
      {shown.map(({ heading, rows }, index) => {
        const entries = rows.map((option) => (
          <MenuRadioItem key={option[0]} value={option[0]} closeOnClick>
            {row(option)}
          </MenuRadioItem>
        ));
        return heading === undefined ? (
          entries
        ) : (
          <Fragment key={heading}>
            {index > 0 && <MenuSeparator />}
            <MenuGroup heading={heading}>{entries}</MenuGroup>
          </Fragment>
        );
      })}
    </MenuRadioGroup>
  );
  const menu = (
    <Menu
      onOpenChange={(open) => {
        if (open) {
          setQuery("");
        }
      }}
    >
      <MenuTrigger
        nativeButton={false}
        aria-label={`${label}: ${said.join(" ")}`}
        className={PRESSED}
        render={<span />}
      >
        {words}
      </MenuTrigger>
      <MenuPopup align="start" className={groups.length > 0 ? "w-60" : undefined}>
        {searchable ? (
          <>
            <MenuFilterInput aria-label="Search places and levels" placeholder="Search places and levels" />
            <MenuList>{items}</MenuList>
          </>
        ) : (
          items
        )}
      </MenuPopup>
    </Menu>
  );
  return searchable ? (
    <MenuFilter filter={null} autoHighlight="always" value={query} onValueChange={setQuery}>
      {menu}
    </MenuFilter>
  ) : (
    menu
  );
}

type SentenceProps = LongerState["sentence"];

function RuleDetails({ verb, value, onChange, issue, canMakeDefault }: SentenceProps) {
  const { level } = value;
  return (
    <div className="mt-2 grid gap-2">
      {level?.copy !== undefined && (
        <>
          <Input
            aria-label="Name of copy"
            placeholder="Name of copy"
            maxLength={40}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
              }
            }}
            value={level.copy}
            onChange={(event) => {
              onChange({ ...value, level: { ...level, copy: event.currentTarget.value } });
            }}
          />
          <SwitchField
            label="Hide original from pickers"
            checked={level.hideOriginal ?? false}
            onChange={(hideOriginal) => {
              onChange({ ...value, level: { ...level, hideOriginal } });
            }}
          />
          {canMakeDefault && (
            <SwitchField
              label="Make copy the default"
              checked={level.makeDefault ?? false}
              onChange={(makeDefault) => {
                onChange({ ...value, level: { ...level, makeDefault } });
              }}
            />
          )}
        </>
      )}
      {issue !== undefined ? (
        <p className="text-error-foreground">{issue}</p>
      ) : (
        level !== undefined && (
          <Note tone="warning">
            Permanent for every thread using this level.
            {level.copy !== undefined &&
              (canMakeDefault && level.makeDefault
                ? " Threads using the global default switch to the copy."
                : " No existing thread switches to the copy.")}
            {level.source.id === "colleague" &&
              " The copy asks before creating sandboxes unless this rule decides that."}
            {verb === "Allow" && " Other rules may still take precedence."}
          </Note>
        )
      )}
    </div>
  );
}

/** What is said for longer, where and for how long, in one sentence. */
export function Sentence(props: SentenceProps) {
  const { verb, steps, places, value, onChange, levels } = props;
  const { step, place, howLong, level } = value;
  const isOnlyTurn = places.length === 0;
  const isLevel = !isOnlyTurn && place === "level";

  const groups =
    levels.length === 0
      ? []
      : [
          {
            heading: "Permission levels",
            options: levels.map(({ id, name }) => [keyOf(id), isBuiltIn(id) ? `Copy ${name}…` : name, id] as const),
          },
        ];

  const choose = (next: string) => {
    const source = levels.find(({ id }) => keyOf(id) === next);
    if (source === undefined) {
      onChange({ step, howLong: howLong === "turn" ? "today" : howLong, place: next });
      return;
    }
    onChange({ step, howLong, place: "level", level: isBuiltIn(source.id) ? { source, copy: "" } : { source } });
  };

  return (
    <>
      <p className="text-sm leading-7 wrap-anywhere max-md:text-base max-md:leading-9">
        {verb}{" "}
        <Pressed
          label="What"
          value={String(step)}
          options={steps.map((things, index) => [String(index), thingsInSentence(things, calledServer)])}
          onChange={(next) => {
            onChange({ ...value, step: Number(next) });
          }}
        />{" "}
        {/* A turn is somewhere already. */}
        {!isOnlyTurn && (isLevel || howLong !== "turn") && (
          <>
            <Pressed
              label="Where"
              value={level === undefined ? place : keyOf(level.source.id)}
              selected={
                level === undefined
                  ? undefined
                  : level.copy === undefined
                    ? `on ${level.source.name}`
                    : `on a copy of ${level.source.name}`
              }
              options={places.map(({ id, words }) => [id, words] as const)}
              groups={groups}
              onChange={choose}
            />{" "}
          </>
        )}
        {!isLevel && (
          <Pressed
            label="How long"
            value={howLong}
            options={isOnlyTurn ? HOW_LONG.filter(([id]) => id === "turn") : HOW_LONG}
            groups={!isOnlyTurn && howLong === "turn" ? groups : []}
            onChange={(next) => {
              const duration = HOW_LONG.find(([id]) => id === next);
              if (duration !== undefined) {
                onChange({ ...value, howLong: duration[0] });
              } else {
                choose(next);
              }
            }}
          />
        )}
      </p>
      {isLevel && <RuleDetails {...props} />}
    </>
  );
}
