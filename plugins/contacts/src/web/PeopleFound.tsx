import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";

import { whereOf } from "../Contact.ts";
import type { ContactLine } from "../Contact.ts";
import { useCalled, useContacts } from "../client/contacts.ts";

export const NOBODY: ReadonlyArray<ContactLine> = [];

export const wordsOf = ({ note, handles }: ContactLine): string =>
  [note, ...handles.flatMap((one) => [one.who.handle ?? "", one.who.name ?? "", whereOf(one)])].join(" ");

/** For the search of the settings. */
export function PeopleFound({ children }: SettingsThingsProps) {
  const { data = NOBODY } = useContacts();
  const called = useCalled(data);
  return children(data.map((line) => ({ key: line.id, title: called(line), words: wordsOf(line) })));
}
