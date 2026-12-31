import { Mentions } from "@loft/plugin/web/Mentions";
import { makeTab } from "@loft/plugin/web/Tab";
import type { TabLabel } from "@loft/plugin/web/Tab";
import { later } from "@loft/ui/later";
import { UserRoundIcon } from "lucide-react";
import type { ReactNode } from "react";

import { isContactId, PERSON } from "../Contact.ts";
import type { ContactLine } from "../Contact.ts";
import { useCalled, useContacts } from "../client/contacts.ts";
import { PERSON_TAB } from "../client/tabs.ts";
import { PersonMark } from "./marks.tsx";

const Person = later(() => import("./Person.tsx").then((file) => file.Person));
const NOBODY: ReadonlyArray<ContactLine> = [];

type In = (node: ReactNode) => ReactNode;

interface PersonLabelProps {
  readonly contactId: string;
  /** What a message calls them, for whoever is not there any more. */
  readonly written?: string;
  readonly children: (label: TabLabel) => ReactNode;
}
function PersonLabel({ contactId, written = "Contact", children }: PersonLabelProps) {
  const { data = NOBODY } = useContacts();
  const line = data.find(({ id }) => id === contactId);
  const called = useCalled(line === undefined ? NOBODY : [line]);
  const title = line === undefined ? written : called(line);
  return children({ title, icon: <PersonMark name={title} isBot={line?.isBot === true} className="size-4" /> });
}

/** The tab of somebody, and how a message that names them looks. */
export const makeTabs = (inContacts: In) => {
  const person = makeTab(PERSON_TAB, {
    render: ({ params: { contactId }, become }) =>
      inContacts(
        <div className="h-full overflow-y-auto overscroll-y-contain bg-background p-4">
          <Person
            key={contactId}
            contactId={contactId}
            onBecome={(next) => {
              become(PERSON_TAB.at({ contactId: next }));
            }}
          />
        </div>,
      ),
    Label: ({ params: { contactId }, children }) =>
      inContacts(<PersonLabel contactId={contactId}>{children}</PersonLabel>),
    kindLabel: { title: "A person", icon: UserRoundIcon },
  });
  const mention = Mentions.add({
    kind: PERSON,
    Label: ({ id, written, children }) =>
      inContacts(
        <PersonLabel contactId={id} written={written}>
          {children}
        </PersonLabel>,
      ),
    tab: (id) => (isContactId(id) ? PERSON_TAB.at({ contactId: id }) : undefined),
  });
  return { person, mention };
};
