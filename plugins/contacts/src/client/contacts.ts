import type { Known } from "@loft/domain/Who";
import type { ZoneId } from "@loft/domain/Zone";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { makePluginContext } from "@loft/plugin/client/shared";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { CONTACTS, somebodyIn } from "../Contact.ts";
import type { ContactId, ContactLine, HandleId, JoinId, ProposalId, SaveContact } from "../Contact.ts";
import { ContactRpcs, SENT_AGAIN } from "../ContactRpcs.ts";
import type { SearchPlace } from "../ContactRpcs.ts";
import { TOPICS } from "../topics.ts";

/** Asks the server's half. */
export const makeContacts = Effect.fn("makeContacts")(function* () {
  const client = yield* clientOf(ContactRpcs, SENT_AGAIN);

  return { client };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<ReturnType<typeof makeContacts>>>()(
  "contacts/Client",
) {}
export const { within, useShared } = makePluginContext<Effect.Success<ReturnType<typeof makeContacts>>>();
const useClient = () => useShared().client;

/** The server tells when these are to be read again. */
const toldBy = (...of: ReadonlyArray<string | null>) => ({
  queryKey: [CONTACTS, TOPICS.people, ...of],
  staleTime: Infinity,
});
/** What services say is good for a while. */
const NAMES_LAST = 10 * 60_000;
const FOUND_LASTS = 60_000;

const NOBODY: ReadonlyArray<ContactLine> = [];

/** All of all zones, those that matter most first. */
export function useContacts() {
  const client = useClient();
  return useQuery({ ...toldBy("list"), queryFn: asking(() => client.list()) });
}

/** Whom a conversation of the zone may speak of. */
export function useOffered(zoneId: ZoneId): ReadonlyArray<ContactLine> {
  const client = useClient();
  return useQuery({ ...toldBy("offered", zoneId), queryFn: asking(() => client.offered({ zoneId })) }).data ?? NOBODY;
}

export function useContact(contactId: ContactId) {
  const client = useClient();
  return useQuery({ ...toldBy("one", contactId), queryFn: asking(() => client.get({ contactId })) });
}

/** What to call each of them. Of some a service lets nobody keep the name: it is asked for, and there a moment later. */
export function useCalled(lines: ReadonlyArray<ContactLine>): (line: ContactLine) => string {
  const client = useClient();
  const contactIds = lines
    .filter(({ name }) => name === null)
    .map(({ id }) => id)
    .toSorted();
  const { data = [] } = useQuery({
    queryKey: [CONTACTS, "names", ...contactIds],
    queryFn: asking(() => client.names({ contactIds })),
    enabled: contactIds.length > 0,
    staleTime: NAMES_LAST,
    placeholderData: keepPreviousData,
  });
  const names = new Map(data.map(({ id, name }) => [id, name]));
  return ({ id, name, handles }) => name ?? names.get(id) ?? somebodyIn(handles);
}

const NO_PLACES: ReadonlyArray<SearchPlace> = [];
/**
 * Asks all services of a zone at once, each of which answers in its own time. Without words nobody is asked. `canAsk` is
 * whether there are any.
 */
export function useSearch(zoneId: ZoneId, words: string) {
  const client = useClient();
  const { data: places = NO_PLACES } = useQuery({
    queryKey: [CONTACTS, "places", zoneId],
    queryFn: asking(() => client.places({ zoneId })),
    staleTime: FOUND_LASTS,
  });
  const wanted = words === "" ? NO_PLACES : places;
  const answers = useQueries({
    queries: wanted.map(({ service, key }) => ({
      queryKey: [CONTACTS, "search", zoneId, service, key, words],
      queryFn: asking(() => client.search({ zoneId, service, key, words })),
      staleTime: FOUND_LASTS,
      // Another service may answer meanwhile, and the next letter asks anew.
      retry: false,
    })),
  });
  return {
    canAsk: places.length > 0,
    answers: wanted.map((place, index) => ({
      place,
      found: answers[index]?.data ?? [],
      isAsked: answers[index]?.isPending ?? false,
      problem: answers[index]?.error?.message,
    })),
  };
}

export function useBring() {
  const client = useClient();
  return usePluginChange(CONTACTS, (one: { readonly who: Known; readonly zoneId: ZoneId }) => client.bring(one));
}
export function useSave() {
  const client = useClient();
  return usePluginChange(CONTACTS, (contact: SaveContact) => client.save(contact));
}
export function useJoin() {
  const client = useClient();
  return usePluginChange(CONTACTS, (both: { readonly contactId: ContactId; readonly into: ContactId }) =>
    client.join(both),
  );
}
export function useUndoJoin() {
  const client = useClient();
  return usePluginChange(CONTACTS, (joinId: JoinId) => client.undoJoin({ joinId }));
}
export function useSeparate() {
  const client = useClient();
  return usePluginChange(CONTACTS, (handleId: HandleId) => client.separate({ handleId }));
}
/** What agents have proposed, and the person has not decided yet. */
export function useProposals() {
  const client = useClient();
  return useQuery({
    queryKey: [CONTACTS, TOPICS.proposals],
    staleTime: Infinity,
    queryFn: asking(() => client.proposals()),
  });
}
export function useDecide() {
  const client = useClient();
  return usePluginChange(
    CONTACTS,
    (decided: { readonly agreed: ReadonlyArray<ProposalId>; readonly refused: ReadonlyArray<ProposalId> }) =>
      client.decide(decided),
  );
}
export function useRemove() {
  const client = useClient();
  return usePluginChange(CONTACTS, (contactId: ContactId) => client.remove({ contactId }));
}
