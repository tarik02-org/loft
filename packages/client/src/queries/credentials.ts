import type { CredentialRef } from "@loft/domain/Credential";
import type { CredentialGrant } from "@loft/domain/CredentialGrant";
import type { CreateCredential, SaveCredential } from "@loft/domain/Keychain";
import type { CardId } from "@loft/domain/CredentialCard";
import type { CredentialHome } from "@loft/domain/CredentialMove";
import { ask } from "@loft/plugin/host/ask";
import { useSteadyMutation } from "@loft/plugin/client/change";
import { useQuery } from "@tanstack/react-query";
import type * as Effect from "effect/Effect";

import { KEYS } from "#/connection/keys.ts";
import { client, orUnread } from "#/connection/client.ts";
import { loft } from "#/connection/rpc.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

export const useCreateCredential = () =>
  useChange((credential: CreateCredential) => loft["credentials.create"](credential), {
    reads: [KEYS.keychain, KEYS.secrets],
  });

export const useUpdateCredential = () =>
  useChange((credential: SaveCredential & { readonly ref: CredentialRef }) => loft["credentials.update"](credential), {
    reads: [KEYS.keychain, KEYS.secrets],
  });

export const useRemoveCredential = () =>
  useChange((ref: CredentialRef) => loft["credentials.remove"]({ ref }), { reads: [KEYS.keychain, KEYS.secrets] });

/** Those that were given to conversations with a message. */
export const useGivenSecrets = () =>
  useQuery({ ...toldBy(KEYS.givenSecrets), queryFn: () => ask(loft["credentials.given"]()) });

export const useTakeSecretBack = () =>
  useChange((given: Pick<CredentialGrant, "threadId" | "ref">) => loft["credentials.takeBack"](given), {
    reads: [KEYS.givenSecrets, KEYS.keychain, KEYS.secrets],
  });

interface Moved {
  readonly ref: CredentialRef;
  readonly to: CredentialHome;
  readonly description?: string;
}
/** Has one be for a project or for zones, which was for others or for a conversation. It gets another name with that. */
export const useMoveCredential = () =>
  useChange((moved: Moved) => loft["credentials.move"](moved), {
    reads: [KEYS.keychain, KEYS.secrets, KEYS.givenSecrets],
  });

/** What that would change. */
export const useCredentialMove = ({ ref, to }: Pick<Moved, "ref" | "to">) =>
  useQuery({
    queryKey: [...KEYS.secrets, "move", ref, to],
    queryFn: () => ask(loft["credentials.tryMove"]({ ref, to })),
    gcTime: 0,
  });

/** All that is secret here. Not everything that it says is told of, so whoever opens the page has it read again. */
export const useSecrets = () => useQuery({ queryKey: KEYS.secrets, queryFn: () => ask(loft["secrets.list"]()) });

/** It opens all that is sealed, so it is asked for once for each look at the page. */
export const useNewTlsKey = () => useChange(() => loft["secrets.newTlsKey"](), { reads: [KEYS.serverKey] });

export const useServerKey = () =>
  useQuery({ queryKey: KEYS.serverKey, queryFn: () => ask(loft["secrets.serverKey"]()), refetchOnWindowFocus: false });

/** How the credentials of a card are now, without a value. */
export const useCardNow = (id: CardId) =>
  useQuery({
    queryKey: [...KEYS.secrets, "card", id],
    queryFn: () => ask(loft["secrets.card"]({ id })),
    retry: false,
  });

export type Wanted = Parameters<typeof client.keychain.takeOut>[0]["payload"];
/** What the keychain hides, for its person. No cache has it: whoever shows it lets it go again. */
export const takeOut = (wanted: Wanted) => orUnread(client.keychain.takeOut({ payload: wanted }));
export type TakenOut = Effect.Success<ReturnType<typeof takeOut>>;

/** Opens a place for passwords that a plugin brings. */
export const useUnlockPlace = () =>
  useSteadyMutation({ mutationFn: (wanted: UnlockPlace) => ask(loft["secrets.unlock"](wanted)), gcTime: 0 });
type UnlockPlace = Parameters<(typeof loft)["secrets.unlock"]>[0];

/** The code of a login, and the next one once it is over. */
export const useCodeNow = (ref: CredentialRef) =>
  useQuery({
    queryKey: [...KEYS.codeNow, ref],
    queryFn: () => ask(loft["secrets.codeNow"]({ ref })),
    refetchInterval: ({ state: { data } }) => (data === undefined || data === null ? false : Math.max(500, data.lasts)),
    gcTime: 0,
    staleTime: 0,
  });

export const usePublicKey = (ref: CredentialRef) =>
  useQuery({
    queryKey: [...KEYS.publicKey, ref],
    queryFn: () => ask(loft["credentials.publicKey"]({ ref })),
    // One that was replaced must not be there to copy.
    gcTime: 0,
    retry: false,
  });
