import { fits, groupsOf, named, stillThere } from "@loft/plugin/client/facets";
import type { Facet } from "@loft/plugin/client/facets";
import { useZones } from "@loft/plugin/client/known";
import { useSeveral } from "@loft/plugin/client/several";
import { useView } from "@loft/plugin/client/view";
import { ListSearch } from "@loft/plugin/kit/ListSearch";
import { choiceOf, chooseOnClick, RowCheckbox, SelectionBar, stepsChoosing } from "@loft/plugin/kit/ListSelection";
import type { RowChoice } from "@loft/plugin/kit/ListSelection";
import { Badge } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { ContextMenu, MenuButton } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence, FormDialog, Modal, ModalView } from "@loft/ui/dialogs";
import { OneOf } from "@loft/ui/fields";
import { Empty, Problem } from "@loft/ui/notes";
import { BotMark } from "@loft/ui/parts";
import { Select } from "@loft/ui/select";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { ShownMark, ShownThing } from "@loft/ui/ShownThing";
import { STEP } from "@loft/ui/stepAlong";
import { Things } from "@loft/ui/Things";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { EllipsisIcon, EyeIcon, MergeIcon, Trash2Icon } from "lucide-react";
import { useContext, useState } from "react";

import { isContactId } from "../Contact.ts";
import type { ContactId, ContactLine } from "../Contact.ts";
import { useCalled, useContacts, useJoin, useRemove } from "../client/contacts.ts";
import { PersonMark } from "./marks.tsx";
import { NOBODY, wordsOf } from "./PeopleFound.tsx";
import { Person } from "./Person.tsx";
import { ToDecide } from "./Proposals.tsx";

/** More are only found by a search: whoever comments somewhere comes in, and there may be thousands. */
const MOST = 200;

const Which = Schema.Literals(["known", "bots", "seen"]);
const ContactFilter = Schema.Struct({
  words: Schema.String,
  which: Which,
  chosen: Schema.Array(Schema.String),
});
const NO_FILTER: typeof ContactFilter.Type = { words: "", which: "known", chosen: [] };

const IS: Readonly<Record<typeof Which.Type, (line: ContactLine) => boolean>> = {
  known: ({ isOnlySeen }) => !isOnlySeen,
  bots: ({ isBot }) => isBot,
  seen: ({ isOnlySeen }) => isOnlySeen,
};

const handlesOf = ({ handles }: ContactLine, called: string): string =>
  handles
    .map(({ who: { handle }, serviceName }) =>
      handle === undefined || handle === called ? serviceName : `${handle}, ${serviceName}`,
    )
    .join(" · ");

const servicesOf = ({ handles }: ContactLine): string =>
  [...new Set(handles.map(({ serviceName }) => serviceName))].join(" · ");

/** What a row says of somebody in settings search: the note, or who they are where. */
const detailOf = (line: ContactLine, called: string): string =>
  line.note === "" ? handlesOf(line, called) : line.note;

type Asked =
  | { readonly kind: "remove"; readonly lines: ReadonlyArray<ContactLine> }
  | { readonly kind: "merge"; readonly lines: ReadonlyArray<ContactLine> };

/** Everybody, on a page of the app: compact list + toolbar on its page, `Things` in global settings search. */
export const People = () => (useIsSearched() ? <Found /> : <List />);

function List() {
  const [filter, setFilter] = useView("contacts/filter", ContactFilter, NO_FILTER);
  const { id: cameFor } = useContext(ShownThing);
  const zones = useZones();
  const { data, error } = useContacts();
  const all = data ?? NOBODY;
  const called = useCalled(all);
  const [openId, setOpenId] = useState<ContactId>();
  const [asked, setAsked] = useState<Asked>();

  const facets: ReadonlyArray<Facet<ContactLine>> = [
    {
      id: "service",
      name: "Service",
      of: ({ handles }) => [...new Set(handles.map(({ serviceName }) => serviceName))].map(named),
    },
    ...(zones.length > 1
      ? [
          {
            id: "zone",
            name: "Zone",
            of: ({ handles }) => {
              const ids = new Set(handles.flatMap(({ zoneIds }) => zoneIds));
              return zones.filter(({ id }) => ids.has(id)).map(({ id, name }) => ({ id, name }));
            },
            called: (id: string) => zones.find((zone) => zone.id === id)?.name,
          } satisfies Facet<ContactLine>,
        ]
      : []),
  ];

  const chosen = stillThere(facets, filter.chosen);
  const words = SearchWords.of(filter.words);
  const fitting = all.filter(
    (line) =>
      fits(facets, line, chosen) &&
      // Whoever looks for somebody finds them, however little they were heard of.
      (words.length === 0 ? IS[filter.which](line) : SearchWords.areIn(`${called(line)} ${wordsOf(line)}`, words)),
  );
  const listed = fitting.slice(0, MOST);
  const shown = [...all.filter(({ id }) => id === cameFor && !listed.some((one) => one.id === id)), ...listed];
  const several = useSeveral(shown.map(({ id }) => id));
  const onlySeen = all.filter(IS.seen).length;
  const groups = groupsOf(facets, all, chosen);

  const chosenLines = shown.filter(({ id }) => several.ids.has(id));
  const removable = chosenLines.filter(({ isMe }) => !isMe);

  if (data === undefined) {
    return error === null ? null : <Problem error={error} />;
  }

  return (
    <>
      <ToDecide />
      <Problem error={error} />
      {all.length === 0 ? (
        <section aria-label="Contacts" className="grid justify-items-center">
          <Empty>No contacts yet. People and bots are added when they first appear in a thread.</Empty>
        </section>
      ) : (
        <section aria-label="Contacts" className="flex flex-1 flex-col">
          <div {...stepsChoosing(several, (raw) => (isContactId(raw) ? raw : undefined))} className="text-sm">
            <ListSearch
              what="contacts"
              words={filter.words}
              onWords={(next) => {
                setFilter({ ...filter, words: next });
              }}
              groups={groups}
              chosen={chosen}
              onChoose={(next) => {
                setFilter({ ...filter, chosen: next });
              }}
            >
              <Select
                aria-label="Who"
                value={filter.which}
                options={[
                  ["known", "Known"],
                  ["bots", "Bots"],
                  ["seen", `Only seen (${onlySeen})`],
                ]}
                onChange={(which) => {
                  setFilter({ ...filter, which });
                }}
              />
            </ListSearch>
            {fitting.length > MOST && (
              <p className="px-2 pb-1 text-xs text-muted-foreground">
                Showing {MOST} of {fitting.length}. Search to find the others.
              </p>
            )}
            {shown.length === 0 ? (
              <p className="px-2 py-2 text-muted-foreground max-md:text-base">No results</p>
            ) : (
              shown.map((line) => (
                <ContactRow
                  key={line.id}
                  line={line}
                  name={called(line)}
                  choice={choiceOf(several, line.id)}
                  onOpen={() => {
                    setOpenId(line.id);
                  }}
                  onAskRemove={() => {
                    setAsked({ kind: "remove", lines: [line] });
                  }}
                />
              ))
            )}
          </div>
          <SelectionBar
            label="Actions for selected contacts"
            chosenCount={chosenLines.length}
            totalCount={shown.length}
            onAll={several.all}
            onNone={several.none}
          >
            {chosenLines.length >= 2 && (
              <Button
                size="sm"
                variant="outline"
                aria-label="Merge selected contacts"
                onClick={() => {
                  setAsked({ kind: "merge", lines: chosenLines });
                }}
              >
                <MergeIcon />
                Merge…
              </Button>
            )}
            {removable.length > 0 && (
              <Button
                size="sm"
                variant="destructive-outline"
                aria-label="Delete selected contacts"
                onClick={() => {
                  setAsked({ kind: "remove", lines: removable });
                }}
              >
                <Trash2Icon />
                Delete…
              </Button>
            )}
          </SelectionBar>
        </section>
      )}
      <DialogPresence>
        {openId === undefined ? undefined : (
          <PersonDialog
            contactId={openId}
            onClose={() => {
              setOpenId(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {asked === undefined ? undefined : asked.kind === "remove" ? (
          <RemoveContactsDialog
            lines={asked.lines}
            called={called}
            onDone={several.none}
            onClose={() => {
              setAsked(undefined);
            }}
          />
        ) : (
          <MergeContactsDialog
            lines={asked.lines}
            called={called}
            onDone={several.none}
            onClose={() => {
              setAsked(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

interface ContactRowProps {
  readonly line: ContactLine;
  readonly name: string;
  readonly choice: RowChoice;
  readonly onOpen: () => void;
  readonly onAskRemove: () => void;
}

function ContactRow({ line, name, choice, onOpen, onAskRemove }: ContactRowProps) {
  const { isChosen, isChoosing, onTurn, onHold } = choice;
  const services = servicesOf(line);
  const subtitle = line.note !== "" ? line.note : handlesOf(line, name);
  const entries = () => [
    { label: "Open", icon: EyeIcon, onSelect: onOpen },
    !line.isMe && { label: "Delete…", icon: Trash2Icon, destructive: true as const, onSelect: onAskRemove },
  ];
  return (
    <ContextMenu
      onHold={onHold}
      entries={entries}
      render={
        <div
          data-setting={line.id}
          data-chosen={isChosen ? "" : undefined}
          className="group/row relative flex items-center gap-1 rounded-(--control-radius) select-none md:hover:bg-accent/60 data-chosen:bg-chosen"
        />
      }
    >
      <ShownMark id={line.id} />
      <button
        {...STEP}
        type="button"
        aria-pressed={isChoosing ? isChosen : undefined}
        className={cn(
          "flex min-w-0 flex-1 cursor-pointer gap-2.5 rounded-(--control-radius) px-2 py-2 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent md:py-1.5",
          subtitle !== "" && "min-h-14 md:min-h-12",
        )}
        onClick={(event) => {
          if (isChoosing || event.shiftKey || event.metaKey || event.ctrlKey) {
            chooseOnClick(choice, event);
          } else {
            onOpen();
          }
        }}
        onKeyDown={(event) => {
          if (event.key === " ") {
            event.preventDefault();
            onTurn();
          }
        }}
      >
        <span
          className={cn(
            "flex h-6 w-5 shrink-0 items-center justify-center md:h-5",
            isChoosing
              ? "invisible"
              : "pointer-fine:group-hover/row:invisible group-has-[[role=checkbox]:focus-visible]/row:invisible",
          )}
        >
          <PersonMark name={name} isBot={line.isBot} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2 leading-6 max-md:text-base md:leading-5">
            <span className="min-w-0 truncate font-medium">{name}</span>
            {line.isMe && <Badge variant="secondary">You</Badge>}
            {line.isBot && <BotMark />}
            {line.note !== "" && services !== "" && (
              <span className="ms-auto shrink-0 truncate text-faint-foreground max-md:text-sm md:text-xs">
                {services}
              </span>
            )}
          </span>
          {subtitle !== "" && (
            <span className="block truncate text-faint-foreground max-md:text-sm md:text-xs">{subtitle}</span>
          )}
        </span>
      </button>
      <RowCheckbox name={name} choice={choice} />
      <MenuButton
        entries={entries()}
        render={
          <Button size="icon-xs" variant="ghost-muted" className="me-1 shrink-0" aria-label={`More for ${name}`} />
        }
      >
        <EllipsisIcon />
      </MenuButton>
    </ContextMenu>
  );
}

/** Global settings search view: keeps `Things` search matching and `data-found` attributes intact. */
function Found() {
  const { data, error } = useContacts();
  const all = data ?? NOBODY;
  const called = useCalled(all);
  const remove = useRemove();
  return (
    <Things
      id={null}
      title="Contacts"
      description="Who people are in each service, for mentions with @ and for agents."
      ways={[]}
      empty={data === undefined ? null : "No contacts yet."}
      things={all}
      error={error ?? remove.error}
      keyOf={({ id }) => id}
      nameOf={called}
      markOf={(line) => <PersonMark name={called(line)} isBot={line.isBot} />}
      detail={(line) => detailOf(line, called(line))}
      wordsOf={wordsOf}
      state={({ isMe, isBot }) => (isMe ? <Badge variant="secondary">You</Badge> : isBot && <BotMark />)}
      opens={() => "look"}
      dialog={(line, onClose) => <PersonDialog contactId={line?.id} onClose={onClose} />}
      isLasting={({ isMe }) => isMe}
      warning={() =>
        "Your note about them is deleted too. They are added again, without the note, if they appear in a thread."
      }
      onRemove={({ id }) => remove.run(id)}
    />
  );
}

interface RemoveContactsDialogProps {
  readonly lines: ReadonlyArray<ContactLine>;
  readonly called: (line: ContactLine) => string;
  readonly onDone: () => void;
  readonly onClose: () => void;
}

function RemoveContactsDialog({ lines, called, onDone, onClose }: RemoveContactsDialogProps) {
  const remove = useRemove();
  const first = lines[0];
  const title =
    lines.length === 1 && first !== undefined ? `Delete “${called(first)}”?` : `Delete ${lines.length} contacts?`;
  const description =
    lines.length === 1
      ? "Your note about them is deleted too. They are added again, without the note, if they appear in a thread."
      : "Your notes about them are deleted too. They are added again, without the notes, if they appear in a thread.";
  return (
    <ConfirmDialog
      title={title}
      description={description}
      action="Delete"
      onConfirm={() =>
        Effect.map(
          Effect.forEach(lines, ({ id }) => remove.run(id), { concurrency: 1 }),
          () => {
            onDone();
          },
        )
      }
      onClose={onClose}
    />
  );
}

interface MergeContactsDialogProps {
  readonly lines: ReadonlyArray<ContactLine>;
  readonly called: (line: ContactLine) => string;
  readonly onDone: () => void;
  readonly onClose: () => void;
}

function MergeContactsDialog({ lines, called, onDone, onClose }: MergeContactsDialogProps) {
  const join = useJoin();
  const preferred = lines.find(({ isMe }) => isMe) ?? lines[0];
  const [into, setInto] = useState<ContactId | undefined>(preferred?.id);
  const target = into ?? preferred?.id;
  return (
    <FormDialog
      title={`Merge ${lines.length} contacts?`}
      description="Their handles and notes are combined into one contact. You can undo a merge from the contact's page."
      action="Merge"
      onClose={onClose}
      onSubmit={() => {
        if (target === undefined) {
          return Effect.void;
        }
        const others = lines.filter(({ id }) => id !== target);
        return Effect.map(
          Effect.forEach(others, ({ id }) => join.run({ contactId: id, into: target }), { concurrency: 1 }),
          () => {
            onDone();
          },
        );
      }}
    >
      {target !== undefined && (
        <OneOf
          label="Keep as"
          value={target}
          options={lines.map((line) => ({
            id: line.id,
            name: called(line),
            mark: <PersonMark name={called(line)} isBot={line.isBot} />,
          }))}
          onChange={setInto}
        />
      )}
    </FormDialog>
  );
}

interface PersonDialogProps {
  readonly contactId: ContactId | undefined;
  readonly onClose: () => void;
}

function PersonDialog({ contactId, onClose }: PersonDialogProps) {
  const [shown, setShown] = useState(contactId);
  return (
    <Modal className="sm:max-w-xl" onClose={onClose}>
      <ModalView title="Contact" closing="Done" onClose={onClose}>
        {shown !== undefined && <Person contactId={shown} onBecome={setShown} />}
      </ModalView>
    </Modal>
  );
}
