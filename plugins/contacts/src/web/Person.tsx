import type { ThreadId } from "@loft/domain/Thread";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { useBringThreads, useThreads, useZones } from "@loft/plugin/client/known";
import { About } from "@loft/plugin/kit/About";
import { MayAskFor } from "@loft/plugin/kit/MayAskFor";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Badge } from "@loft/ui/badge";
import { Button } from "@loft/ui/button";
import { Field, Labeled, SwitchField, text } from "@loft/ui/fields";
import { Menu, MenuItem, MenuPopup, MenuSearchInput, MenuTrigger } from "@loft/ui/menu";
import { Failed, Problem } from "@loft/ui/notes";
import { OPENS } from "@loft/ui/opens";
import { BotMark, Said, Timestamp } from "@loft/ui/parts";
import { Textarea } from "@loft/ui/textarea";
import { useUnsaved } from "@loft/ui/unsaved";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { LONGEST_NAME, LONGEST_NOTE, doServicesSay, linkOf, whereOf } from "../Contact.ts";
import type { CameUp, Contact, ContactId, ContactLine, Handle, How, JoinedBy } from "../Contact.ts";
import {
  useCalled,
  useContact,
  useContacts,
  useJoin,
  useProposals,
  useSave,
  useSeparate,
  useUndoJoin,
} from "../client/contacts.ts";
import { NOTHING, ProposalRows } from "./Proposals.tsx";
import { PersonMark } from "./marks.tsx";

interface PersonProps {
  readonly contactId: ContactId;
  /** Somebody else is to be shown, as this one is a part of them now. */
  readonly onBecome: (contactId: ContactId) => void;
}

const NOBODY: ReadonlyArray<ContactLine> = [];
const MOST_THREADS = 20;

/** Who somebody is, everywhere: in a tab beside a conversation, or in a dialog of the settings. */
export function Person({ contactId, onBecome }: PersonProps) {
  const { data: contact, error } = useContact(contactId);
  const called = useCalled(contact === undefined ? NOBODY : [contact]);
  if (contact === undefined) {
    return error === null ? null : <Said error>{error.message}</Said>;
  }
  const name = called(contact);
  return (
    <div className="grid gap-6">
      <Who key={contact.id} contact={contact} name={name} />
      <Handles contact={contact} name={name} onBecome={onBecome} />
      {!contact.isMe && contact.handles.length > 0 && (
        <MayAskFor
          name={name}
          isBot={contact.isBot}
          accounts={contact.handles.map((handle) => ({
            who: handle.who,
            label: `${textOf(handle)}, ${whereOf(handle)}`,
          }))}
        />
      )}
      <Proposals contactId={contact.id} />
      <Known contact={contact} />
      <Threads cameUp={contact.cameUp} />
      <Joins contact={contact} />
    </div>
  );
}

const Part = ({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) => (
  <section aria-label={title} className="grid min-w-0 gap-1.5">
    <div className="flex min-h-6 items-center justify-between gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);
const LIST = "divide-y divide-border/60 rounded-lg border border-border/60";
const ROW = "flex min-w-0 items-center gap-2 px-3 py-2 text-sm";
/** A row that leads somewhere. */
const PRESSED = `${ROW} w-full cursor-pointer text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`;

function Who({ contact, name }: { readonly contact: Contact; readonly name: string }) {
  const save = useSave();
  const [isChanged, setIsChanged] = useState(false);
  const [isBot, setIsBot] = useState(contact.isBotSaid ?? false);
  // With another one, the fields begin anew with what is kept.
  const [saved, setSaved] = useState(0);
  const { ownName, note, isMe, handles } = contact;
  const fields = useRef<HTMLFormElement>(null);
  const reset = () => {
    save.reset();
    setIsBot(contact.isBotSaid ?? false);
    setIsChanged(false);
    setSaved(saved + 1);
  };
  const send = (from: HTMLFormElement) => {
    const form = new FormData(from);
    return Effect.map(
      save.run({
        contactId: contact.id,
        name: text(form, "name"),
        note: text(form, "note"),
        isBotSaid: doServicesSay(handles) || (contact.isBotSaid === null && !isBot) ? contact.isBotSaid : isBot,
      }),
      () => {
        setIsChanged(false);
      },
    );
  };
  useUnsaved(isChanged, {
    name,
    isUnsaved: () => !save.isPending,
    canBeSaved: () => fields.current?.checkValidity() === true,
    save: () => (fields.current === null ? Effect.succeed(false) : Effect.isSuccess(send(fields.current))),
    discard: reset,
  });
  return (
    <form
      ref={fields}
      key={saved}
      className="grid gap-4"
      onChange={() => {
        setIsChanged(true);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        // Why it was not is said below.
        Effect.runFork(Effect.ignore(send(event.currentTarget)));
      }}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <PersonMark name={name} isBot={contact.isBot} className="size-8 text-xs" />
        <h2 className="min-w-0 truncate text-base font-semibold">{name}</h2>
        {isMe && <Badge variant="secondary">You</Badge>}
        {contact.isBot && <BotMark />}
      </div>
      <Field label="Name" name="name" maxLength={LONGEST_NAME} defaultValue={ownName ?? ""} placeholder={name} />
      <Labeled
        label="Note"
        hint="Agents in all zones read this, also when this person writes to them. It gives the person no permissions."
      >
        <Textarea
          name="note"
          rows={3}
          maxLength={LONGEST_NOTE}
          defaultValue={note}
          placeholder="Who they are to you, and what agents should know"
        />
      </Labeled>
      {!isMe && !doServicesSay(handles) && (
        <SwitchField
          label="A bot"
          checked={isBot}
          onChange={(next) => {
            setIsBot(next);
            setIsChanged(true);
          }}
        />
      )}
      {save.error !== null && <Failed error={save.error} />}
      {isChanged && (
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" onClick={reset}>
            Cancel
          </Button>
          <Button size="sm" type="submit" isBusy={save.isPending}>
            Save
          </Button>
        </div>
      )}
    </form>
  );
}

interface HandlesProps extends PersonOf {
  readonly name: string;
  readonly onBecome: (contactId: ContactId) => void;
}
interface PersonOf {
  readonly contact: Contact;
}

function Handles({ contact, name, onBecome }: HandlesProps) {
  const zones = useZones();
  const separate = useSeparate();
  const join = useJoin();
  const error = separate.error ?? join.error;
  // An account that somebody is signed in with is theirs, but for what they have joined themselves.
  const isApart = ({ id }: Handle) =>
    contact.handles.length > 1 &&
    (!contact.isMe || contact.joins.some(({ handles }) => handles.length === 1 && handles[0]?.id === id));
  return (
    <Part
      title="Handles"
      action={
        <JoinPicker
          contact={contact}
          name={name}
          isBusy={join.isPending}
          onJoin={(other) => {
            separate.reset();
            // The one that is looked at stays, unless the other one is the person themselves.
            join.mutate(
              { contactId: other, into: contact.id },
              {
                failed: SHOWN_HERE,
                onSuccess: (left) => {
                  if (left !== contact.id) {
                    onBecome(left);
                  }
                },
              },
            );
          }}
        />
      }
    >
      <ul className={LIST}>
        {contact.handles.map((handle) => (
          <li key={handle.id} className={`${ROW} flex-wrap`}>
            <span className="grid min-w-0 flex-1 basis-40">
              <span className="truncate">{textOf(handle)}</span>
              <span className="truncate text-xs text-muted-foreground">{whereOf(handle)}</span>
            </span>
            {zones
              .filter(({ id }) => handle.zoneIds.includes(id))
              .map((zone) => (
                <Badge key={zone.id} variant="outline" size="sm">
                  {zone.name}
                </Badge>
              ))}
            {isApart(handle) && (
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={separate.isPending}
                onClick={() => {
                  join.reset();
                  separate.mutate(handle.id, { failed: SHOWN_HERE });
                }}
              >
                Separate
              </Button>
            )}
          </li>
        ))}
      </ul>
      <Problem error={error} />
    </Part>
  );
}
/** Of a service that lets nobody keep how somebody is called, there is the ID. */
const textOf = ({ who }: Handle): string => who.handle ?? who.name ?? `ID ${who.id}`;

const MOST_OFFERED = 8;

interface JoinPickerProps extends PersonOf {
  readonly name: string;
  readonly isBusy: boolean;
  readonly onJoin: (other: ContactId) => void;
}

/** Says who else this is. */
function JoinPicker({ contact, name, isBusy, onJoin }: JoinPickerProps) {
  const [query, setQuery] = useState("");
  const { data: all = NOBODY, isPending, error } = useContacts();
  const words = SearchWords.of(query);
  const others = all.filter((line) => line.id !== contact.id);
  const called = useCalled(others);
  const fitting = others
    .filter((line) => SearchWords.areIn([called(line), ...line.handles.map(textOf)].join(" "), words))
    .slice(0, MOST_OFFERED);
  return (
    <Menu
      onOpenChange={() => {
        setQuery("");
      }}
    >
      <MenuTrigger render={<Button size="xs" variant="outline" disabled={isBusy} />}>Same as…</MenuTrigger>
      <MenuPopup align="end" className="max-h-80 w-72">
        <MenuSearchInput
          autoFocus
          aria-label={`Who else ${name} is`}
          placeholder={`Who else ${name} is`}
          value={query}
          onChange={({ target }) => {
            setQuery(target.value);
          }}
        />
        <Failed error={error} />
        {fitting.length === 0 && !isPending && error === null && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">No results</p>
        )}
        {fitting.map((line) => (
          <MenuItem
            key={line.id}
            onClick={() => {
              onJoin(line.id);
            }}
          >
            <PersonMark name={called(line)} isBot={line.isBot} />
            <span className="grid min-w-0">
              <span className="truncate">{called(line)}</span>
              <span className="truncate text-xs text-muted-foreground">
                {line.handles.map((handle) => `${textOf(handle)}, ${handle.serviceName}`).join(" · ")}
              </span>
            </span>
            {line.isBot && <BotMark />}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

/** What other plugins have of them, such as memories. */
function Known({ contact: { id, parts } }: PersonOf) {
  return (
    <About links={[id, ...parts].map(linkOf)}>
      {({ title, things, onOpen }) =>
        things.length > 0 && (
          <Part title={title}>
            <ul className={LIST}>
              {things.map((thing) => (
                <li key={thing.id}>
                  <button
                    type="button"
                    className={PRESSED}
                    onClick={() => {
                      onOpen(thing.id);
                    }}
                  >
                    <span className="grid min-w-0">
                      <span className="truncate">{thing.name}</span>
                      {thing.detail !== undefined && (
                        <span className="truncate text-xs text-muted-foreground">{thing.detail}</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </Part>
        )
      }
    </About>
  );
}

const HOW: Readonly<Record<How, string>> = {
  wrote: "Wrote",
  named: "Named",
  given: "Was given something",
  seen: "Seen",
};

/** The conversations that they came up in. What a subagent met is its parent's. */
function Threads({ cameUp }: { readonly cameUp: ReadonlyArray<CameUp> }) {
  const threads = useThreads();
  const goTo = useGoTo();
  const start = useStart();
  const byId = new Map(threads.map((thread) => [thread.id, thread]));
  useBringThreads(cameUp.flatMap(({ threadId }) => [threadId, byId.get(threadId)?.parent?.threadId]));
  const last = new Map<ThreadId, CameUp>();
  for (const one of cameUp) {
    const id = byId.get(one.threadId)?.parent?.threadId ?? one.threadId;
    if (!last.has(id)) {
      last.set(id, one);
    }
  }
  const shown = [...last].flatMap(([id, one]) => {
    const thread = byId.get(id);
    return thread === undefined ? [] : [{ id, title: thread.title, ...one }];
  });
  return (
    shown.length > 0 && (
      <Part title="Came up in">
        <ul className={LIST}>
          {shown.slice(0, MOST_THREADS).map(({ id, title, how, at }) => (
            <li key={id}>
              <button
                {...OPENS}
                type="button"
                className={PRESSED}
                onClick={() => {
                  start(goTo.thread(id));
                }}
              >
                <span className="min-w-0 flex-1 truncate">{title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {HOW[how]} <Timestamp at={at} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Part>
    )
  );
}

const JOINED_BY: Readonly<Record<JoinedBy, string>> = {
  person: "By you",
  agent: "Proposed by an agent, and you agreed",
  address: "Automatically, because two services confirmed the same address",
};

function Proposals({ contactId }: { readonly contactId: ContactId }) {
  const { data: all = NOTHING, error } = useProposals();
  const mine = all.filter(
    (one) => one.contactId === contactId || (one.about._tag === "Same" && one.about.otherId === contactId),
  );
  return error !== null ? (
    <Problem error={error} />
  ) : (
    mine.length > 0 && (
      <Part title="To decide">
        <div className={LIST}>
          <ProposalRows proposals={mine} />
        </div>
      </Part>
    )
  );
}

function Joins({ contact: { joins } }: PersonOf) {
  const undo = useUndoJoin();
  return (
    joins.length > 0 && (
      <Part title="Joined">
        <ul className={LIST}>
          {joins.map(({ id, by, handles, at }) => (
            <li key={id} className={ROW}>
              <span className="grid min-w-0 flex-1">
                <span className="truncate">
                  {handles.length === 0 ? "Handles that are no longer linked" : handles.map(textOf).join(", ")}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {JOINED_BY[by]}, <Timestamp at={at} />
                </span>
              </span>
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={undo.isPending}
                onClick={() => {
                  undo.mutate(id, { failed: SHOWN_HERE });
                }}
              >
                Undo
              </Button>
            </li>
          ))}
        </ul>
        <Problem error={undo.error} />
      </Part>
    )
  );
}
