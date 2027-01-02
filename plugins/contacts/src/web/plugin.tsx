import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { useProjects, useThreads } from "@loft/plugin/client/known";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { Looks } from "@loft/plugin/web/Looks";
import { Pages } from "@loft/plugin/web/Pages";
import { Suggestions } from "@loft/plugin/web/Suggestions";
import { TabKinds } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { UsersRoundIcon } from "lucide-react";
import type { SettingsCountProps } from "@loft/plugin/web/SettingsPage";

import { Client, useProposals, within } from "../client/contacts.ts";
import { contactsClient } from "../client/plugin.ts";
import { PERSON_TAB } from "../client/tabs.ts";
import { PeopleFound } from "./PeopleFound.tsx";
import { Suggest } from "./Suggest.tsx";
import { LinkedLook, WriterLook } from "./WriterLook.tsx";
import { makeTabs } from "./tabs.tsx";

const People = later(() => import("./People.tsx").then((file) => file.People));

function Proposed({ children }: SettingsCountProps) {
  const isHere = useIsUsableHere();
  const threads = useThreads();
  const projects = useProjects();
  const { data } = useProposals();

  if (isHere(NO_ZONE)) {
    return children(data?.length);
  }
  return children(
    data?.filter(({ threadId }) => {
      const projectId = threads.find((one) => one.id === threadId)?.projectId;
      const project = projects.find((one) => one.id === projectId);
      return project !== undefined && isHere(onlyIn(project.zoneId));
    }).length,
  );
}

/** Who is who, in the app: behind `@`, at messages, in tabs, and on a page of the app. */
export const contactsWebPlugin = WebPlugin.drawn(contactsClient, {
  layer: Layer.unwrap(
    Effect.gen(function* () {
      const inContacts = within(yield* Client);
      const { person, mention } = makeTabs(inContacts);
      return Layer.mergeAll(
        TabKinds.add(person),
        mention,
        Suggestions.add({ sign: "@", Suggest: (props) => inContacts(<Suggest {...props} />) }),
        Looks.add({
          of: "writer",
          View: ({ writer, children }) =>
            inContacts(
              <WriterLook writer={writer} at={(contactId) => PERSON_TAB.at({ contactId })}>
                {children}
              </WriterLook>,
            ),
          Linked: ({ writer, children }) => inContacts(<LinkedLook writer={writer}>{children}</LinkedLook>),
        }),
        Pages.add({
          at: "app",
          title: "Contacts",
          Count: (props) => inContacts(<Proposed {...props} />),
          icon: UsersRoundIcon,
          words: "people persons bots handles who github gitlab jira",
          Things: (props) => inContacts(<PeopleFound {...props} />),
          body: () => inContacts(<People />),
        }),
      );
    }),
  ),
});

export default contactsWebPlugin;
