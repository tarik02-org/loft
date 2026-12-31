import type { Mention } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { whoKey } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import type { TabAddress } from "@loft/plugin/client/Tab";
import { useStart } from "@loft/plugin/client/start";
import { useTabs } from "@loft/plugin/client/Tabs";
import { OPENS } from "@loft/ui/opens";
import { BotMark } from "@loft/ui/parts";
import type { ReactNode } from "react";

import { CONTACTS, PERSON, whereOf } from "../Contact.ts";
import type { ContactId, ContactLine } from "../Contact.ts";
import { useCalled, useContacts } from "../client/contacts.ts";
import { PersonMark } from "./marks.tsx";

interface WriterLookProps {
  readonly writer: Known;
  readonly at: (contactId: ContactId) => TabAddress;
  /** What is shown while nobody here knows them. */
  readonly children: ReactNode;
}

const NOBODY: ReadonlyArray<ContactLine> = [];
const PERSON_LINK = { plugin: PluginId.make(CONTACTS), kind: PERSON };

/** The contact that somebody in a service is; nothing while nobody here knows them. */
function useContactOf(writer: Known) {
  const { data = NOBODY } = useContacts();
  const key = whoKey(writer);
  const line = data.find(({ handles }) => handles.some(({ who }) => whoKey(who) === key));
  const called = useCalled(line === undefined ? NOBODY : [line]);
  const handle = line?.handles.find(({ who }) => whoKey(who) === key);
  return line === undefined || handle === undefined ? undefined : { line, handle, name: called(line) };
}

interface LinkedLookProps extends Pick<WriterLookProps, "writer"> {
  readonly children: (mention: Mention | undefined) => ReactNode;
}
/** The contact of somebody whom a text names by their account. */
export function LinkedLook({ writer, children }: LinkedLookProps) {
  const contact = useContactOf(writer);
  return children(contact === undefined ? undefined : { ...PERSON_LINK, id: contact.line.id, label: contact.name });
}

/** Who wrote a message, as the person calls them. It leads to their tab. */
export function WriterLook({ writer, at, children }: WriterLookProps) {
  const tabs = useTabs();
  const start = useStart();
  const contact = useContactOf(writer);
  if (contact === undefined) {
    return children;
  }
  const { line, handle, name } = contact;
  return (
    <span className="flex max-w-1/2 min-w-0 shrink-0 items-center gap-1.5">
      <PersonMark name={name} isBot={line.isBot} className="size-4" />
      <button
        {...OPENS}
        type="button"
        className="min-w-0 cursor-pointer truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          start(tabs.open(at(line.id)));
        }}
      >
        {name}
      </button>
      {line.isBot && <BotMark />}
      <span className="truncate text-xs text-muted-foreground">{whereOf(handle)}</span>
    </span>
  );
}
