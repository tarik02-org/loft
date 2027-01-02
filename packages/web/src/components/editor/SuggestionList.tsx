import { MENTION_ICONS } from "@loft/ui/MentionChip";
import { BotMark } from "@loft/ui/parts";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Listed from "@loft/utils/Listed";
import type { Editor as TiptapEditor } from "@tiptap/core";
import { useEffect, useId, useImperativeHandle, useState } from "react";
import type { ComponentType, Ref } from "react";

import type { Mentionable } from "@loft/client/message/mentionable";
import type { OfferedGroup } from "#/components/editor/PluginSuggestions.tsx";
import { ServerNotes } from "#/components/editor/ServerNotes.tsx";
import type { ServerNote } from "@loft/client/message/serverSkills";
import { currentIn, offeredFor } from "@loft/client/message/suggestions";
import type { OlderOffered, Option, Section, Suggesting } from "@loft/client/message/suggestions";
import type { SlashCommands } from "@loft/client/message/useSlashCommands";
import { iconOf } from "#/components/commands/icons.ts";

/** Whether the list took a key that was pressed in the field. */
export type SuggestionKeys = (event: KeyboardEvent) => boolean;

type Offer = Option<OfferedGroup["rows"][number]>;
type Shown = Section<OfferedGroup["rows"][number]>;

const iconFor = ({ of }: Offer): ComponentType<{ readonly className?: string }> => {
  switch (of._tag) {
    case "Command":
      return iconOf(of.command.id);
    case "Own":
      return MENTION_ICONS[of.mention.kind];
    case "Plugin":
      return of.row.Mark;
  }
};

interface SuggestionListProps {
  readonly keys: Ref<SuggestionKeys>;
  readonly editor: TiptapEditor;
  readonly suggesting: Suggesting;
  /** Those that a message can begin with, where one is being begun. */
  readonly commands?: SlashCommands | undefined;
  /** What Loft offers itself. */
  readonly own: ReadonlyArray<Mentionable>;
  readonly groups: ReadonlyArray<OfferedGroup>;
  readonly older?: OlderOffered | undefined;
  readonly notes: ReadonlyArray<ServerNote>;
  /** By the field: above it, below it in a form, or over the page where the field is in something that scrolls. */
  readonly place: "above" | "below" | "apart";
}

const TITLE = "flex items-center gap-2 px-2.5 pt-1.5 pb-1 text-xs font-medium text-muted-foreground";
const ROW = "flex h-8 items-center px-2.5 text-xs text-muted-foreground max-md:h-11";

/** What a sign offers, by the message field, which keeps the focus. */
export function SuggestionList({
  keys,
  editor,
  suggesting,
  commands,
  own,
  groups,
  older,
  notes,
  place,
}: SuggestionListProps) {
  const { query } = suggesting;
  const listId = useId();
  const [pointed, setPointed] = useState<{ readonly query: string; readonly key: string }>();
  const { sections, options, free, title, areTitled, choose, press } = offeredFor({
    suggesting,
    commands,
    own,
    groups,
    older,
  });
  const current = currentIn(options, pointed, query);
  const point = ({ key }: Offer) => {
    setPointed({ query, key });
  };

  useImperativeHandle(keys, () => (event) => {
    if (event.key === "Escape" && options.length > 0) {
      // It closes the list, and not the dialog that the field is in.
      event.stopPropagation();
      return false;
    }
    return press(event.key, current, point);
  });

  const isOffering = options.length > 0;
  // Readers of the screen say what is highlighted, though the field keeps the focus.
  useEffect(() => {
    if (editor.isDestroyed || !isOffering) {
      return undefined;
    }
    const field = editor.view.dom;
    field.setAttribute("aria-controls", listId);
    field.setAttribute("aria-activedescendant", `${listId}-${current}`);
    return () => {
      field.removeAttribute("aria-controls");
      field.removeAttribute("aria-activedescendant");
    };
  }, [editor, isOffering, listId, current]);

  if (sections.length + notes.length === 0) {
    return null;
  }
  return (
    <div
      // What it is in comes to the top with it.
      data-suggestions=""
      className={cn(
        "pointer-events-none flex max-h-80 flex-col",
        {
          above: "absolute inset-x-0 bottom-full z-30 mb-2",
          below: "absolute inset-x-0 top-full z-30 mt-1",
          apart: "max-h-[min(20rem,var(--available-height))] w-(--anchor-width) max-w-lg min-w-72",
        }[place],
      )}
    >
      <div
        className={cn(
          "pointer-events-auto max-h-[inherit] shrink-0 overflow-y-auto rounded-xl border p-1 shadow-lg",
          // A dialog is glass itself, and what is in it would show through.
          place === "below" ? "bg-popover" : "glass-popup",
        )}
      >
        <div id={listId} role="listbox" aria-label={title}>
          {sections.map((section) => (
            <div key={section.key} role="group" aria-label={section.title}>
              {areTitled && (
                <div className={TITLE}>
                  <span aria-hidden>{section.title}</span>
                  {section.rowsLater !== undefined && <Asked notes={section.notes} />}
                </div>
              )}
              {section.options.map((option) => (
                <OptionRow
                  key={option.key}
                  option={option}
                  Icon={iconFor(option)}
                  id={`${listId}-${options.indexOf(option)}`}
                  isCurrent={option === options[current]}
                  onPoint={() => {
                    point(option);
                  }}
                  onChoose={() => {
                    choose(option);
                  }}
                />
              ))}
              {section.rowsLater !== undefined && <RowsLater count={section.rowsLater} notes={section.notes} />}
              {(section.rowsLater === undefined ? section.notes : []).map(({ id, name, problem }) => (
                <div
                  key={id}
                  role="status"
                  aria-label={problem === undefined ? `Loading from ${name}` : undefined}
                  className="flex min-h-7 items-center gap-2 px-2.5 text-xs text-muted-foreground"
                >
                  {problem === undefined && (
                    <span className="flex size-4 shrink-0 items-center justify-center">
                      <Spinner size="sm" tone="muted" aria-label={`Loading from ${name}`} />
                    </span>
                  )}
                  <span className="min-w-0 wrap-anywhere">{problem === undefined ? name : `${name}: ${problem}`}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
        {notes.length > 0 && <ServerNotes notes={notes} isBelowOthers={options.length > 0} />}
      </div>
      {place === "above" && (
        <div aria-hidden className="min-h-0 overflow-hidden">
          {free.hasTitle && <div className={cn(TITLE, "invisible")}>In the services</div>}
          <Rows count={free.rows} />
        </div>
      )}
    </div>
  );
}

/** Who is asked now, beside the title: it takes no room of its own. */
function Asked({ notes }: Pick<Shown, "notes">) {
  const asked = notes.filter(({ problem }) => problem === undefined).map(({ name }) => name);
  return asked.length === 0 ? null : (
    <span role="status">
      <Spinner size="sm" tone="muted" aria-label={`Asking ${Listed.and(asked)}`} />
    </span>
  );
}

/** The place of so many rows. */
const Rows = ({ count }: { readonly count: number }) =>
  Array.from({ length: count }, (_, at) => <div key={at} aria-hidden className={ROW} />);

/** Why some do not come, and the place of those that may come yet. */
const RowsLater = ({ count, notes }: Pick<Shown, "notes"> & { readonly count: number }) => (
  <>
    {notes.flatMap(({ id, name, problem }) =>
      problem === undefined
        ? []
        : [
            <div key={id} role="status" className={ROW}>
              <span className="min-w-0 truncate">{`${name}: ${problem}`}</span>
            </div>,
          ],
    )}
    <Rows count={count} />
  </>
);

interface OptionRowProps {
  readonly Icon: ReturnType<typeof iconFor>;
  readonly option: Offer;
  readonly id: string;
  readonly isCurrent: boolean;
  readonly onPoint: () => void;
  readonly onChoose: () => void;
}

const OptionRow = ({
  Icon,
  option: { label, hint, tag, isBot, isExplained, isNamed },
  id,
  isCurrent,
  onPoint,
  onChoose,
}: OptionRowProps) => (
  <button
    type="button"
    id={id}
    role="option"
    tabIndex={-1}
    aria-selected={isCurrent}
    ref={(element) => {
      if (isCurrent) {
        element?.scrollIntoView({ block: "nearest" });
      }
    }}
    className={cn(
      "flex h-8 max-md:h-11 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 text-start text-sm",
      isCurrent && "bg-accent",
    )}
    onPointerMove={onPoint}
    // The field keeps the focus.
    onMouseDown={(event) => {
      event.preventDefault();
    }}
    onClick={onChoose}
  >
    <Icon className="size-4 shrink-0 text-icon-muted" />
    <span
      className={
        isExplained
          ? "max-w-1/2 shrink-0 truncate"
          : isNamed && hint !== ""
            ? "max-w-2/3 shrink-0 truncate"
            : "min-w-0 truncate"
      }
    >
      {label}
    </span>
    {isBot && <BotMark />}
    <span
      className={cn(
        "text-xs text-muted-foreground",
        isNamed || isExplained ? "min-w-0 flex-1 truncate" : "shrink-0",
        !isNamed && "ms-auto",
      )}
    >
      {hint}
    </span>
    {tag !== undefined && (
      <span className="shrink-0 rounded-sm bg-muted px-1.5 text-xs text-muted-foreground">{tag}</span>
    )}
  </button>
);
