import { useZones } from "@loft/plugin/client/known";
import { useView } from "@loft/plugin/client/view";
import { ShownThing } from "@loft/ui/ShownThing";
import { Things } from "@loft/ui/Things";
import { Badge } from "@loft/ui/badge";
import { Modal, ModalView } from "@loft/ui/dialogs";
import { BotMark } from "@loft/ui/parts";
import { Select } from "@loft/ui/select";
import { ListFilter } from "@loft/ui/settingsLayout";
import { SearchedContext } from "@loft/ui/settingsSearch";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Schema from "effect/Schema";
import { useContext, useState } from "react";

import type { ContactId, ContactLine } from "../Contact.ts";
import { useCalled, useContacts, useRemove } from "../client/contacts.ts";
import { Person } from "./Person.tsx";
import { ToDecide } from "./Proposals.tsx";
import { PersonMark } from "./marks.tsx";
import { NOBODY, wordsOf } from "./PeopleFound.tsx";

/** More are only found by a search: whoever comments somewhere comes in, and there may be thousands. */
const MOST = 200;

const Which = Schema.Literals(["known", "bots", "seen"]);
const Filter = Schema.Struct({ words: Schema.String, which: Which, zone: Schema.String });
const NO_FILTER: typeof Filter.Type = { words: "", which: "known", zone: "" };

const IS: Readonly<Record<typeof Which.Type, (line: ContactLine) => boolean>> = {
  known: ({ isOnlySeen }) => !isOnlySeen,
  bots: ({ isBot }) => isBot,
  seen: ({ isOnlySeen }) => isOnlySeen,
};

/** What a row says of somebody: the note, or who they are where. */
const detailOf = ({ note, handles }: ContactLine, called: string): string =>
  note === ""
    ? handles
        .map(({ who: { handle }, serviceName }) =>
          handle === undefined || handle === called ? serviceName : `${handle}, ${serviceName}`,
        )
        .join(" · ")
    : note;

/** Everybody, on a page of the app. */
export function People() {
  const [filter, setFilter] = useView("settings/contacts", Filter, NO_FILTER);
  const searched = useContext(SearchedContext);
  const { id: cameFor } = useContext(ShownThing);
  const zones = useZones();
  const { data, error } = useContacts();
  const all = data ?? NOBODY;
  const called = useCalled(all);
  const remove = useRemove();
  // One that is gone cannot be chosen, and must not hide everybody.
  const zone = zones.some(({ id }) => id === filter.zone) ? filter.zone : "";
  const words = SearchWords.of(filter.words);
  const fitting = all.filter(
    (line) =>
      (zone === "" || line.handles.some(({ zoneIds }) => zoneIds.some((id) => id === zone))) &&
      // Whoever looks for somebody finds them, however little they were heard of.
      (words.length === 0 ? IS[filter.which](line) : SearchWords.areIn(`${called(line)} ${wordsOf(line)}`, words)),
  );
  const listed = fitting.slice(0, MOST);
  const shown =
    searched === undefined
      ? [...all.filter(({ id }) => id === cameFor && !listed.some((one) => one.id === id)), ...listed]
      : all;
  const onlySeen = all.filter(IS.seen).length;
  return (
    <>
      <ToDecide />
      <Things
        id={null}
        title="Contacts"
        description="Who people are in each service, for mentions with @ and for agents."
        learnMore="People and bots are added when they first appear in a thread. Anyone seen only once is removed after 90 days."
        ways={[]}
        filter={
          all.length > 0 && (
            <ListFilter
              label="Search contacts"
              value={filter.words}
              onChange={(next) => {
                setFilter({ ...filter, words: next });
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
              {zones.length > 1 && (
                <Select
                  aria-label="Zone"
                  className="max-w-48"
                  value={zone}
                  options={[["", "All zones"], ...zones.map(({ id, name }): [string, string] => [id, name])]}
                  onChange={(next) => {
                    setFilter({ ...filter, zone: next });
                  }}
                />
              )}
              {fitting.length > MOST && (
                <p className="w-full text-xs text-muted-foreground">
                  Showing {MOST} of {fitting.length}. Search to find the others.
                </p>
              )}
            </ListFilter>
          )
        }
        empty={data === undefined ? null : all.length > 0 ? "No results" : "No contacts yet."}
        things={shown}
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
    </>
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
