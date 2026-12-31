import type {
  ChangeOAuthApp,
  Connect,
  Connections,
  NewOAuthApp,
  OAuthAppId,
  OtherService,
  StartSignIn,
} from "@loft/domain/Connection";
import { cameBackIn } from "@loft/domain/wayBack";
import type { SignInKind } from "@loft/domain/wayBack";
import { NotDone } from "@loft/plugin/client/NotDone";
import { ask } from "@loft/plugin/host/ask";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { client, orUnread, queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { goToSignIn } from "#/connection/signingIn.ts";
import { useChange } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

/** Leaves the app for the page of a service, which leads back to the settings. */
export const startSignIn = (input: StartSignIn, isWanted: () => boolean) =>
  goToSignIn("service", (from) => orUnread(client.signIns.service({ payload: { ...input, ...from } })), isWanted);

/** Goes on with the address that a page beside the app has led to. Whatever shows it has it once this is over. */
export const finishSignIn = Effect.fnUntraced(function* (kind: SignInKind, address: string) {
  const came = cameBackIn(address);
  if (came === undefined) {
    return yield* new NotDone({
      message: "This isn't the address you end up at after signing in. Sign in first, then copy the full address.",
    });
  }
  const { end, connection: ref } = yield* orUnread(client.signIns.finish({ payload: { kind, came } }));
  const known = [KEYS.connections, KEYS.keychain, KEYS.secrets, KEYS.mcpServers, KEYS.mcpStatus];
  yield* Effect.forEach(known, (queryKey) => Effect.promise(() => queryClient.invalidateQueries({ queryKey })), {
    concurrency: "unbounded",
    discard: true,
  });
  const { connections } = queryClient.getQueryData<Connections>(KEYS.connections) ?? NO_CONNECTIONS;
  return { end, connection: connections.find((one) => one.ref === ref) ?? null };
});

/** For where they are only part of something, such as a name beside a secret. */
export const NO_CONNECTIONS: Connections = { services: [], apps: [], connections: [] };

/** What one can sign in to and is signed in to. */
export const useConnections = () =>
  useQuery({ ...toldBy(KEYS.connections), queryFn: () => ask(loft["connections.list"]()) });

export const useConnect = () =>
  useChange((input: Connect) => loft["connections.connect"](input), {
    reads: [KEYS.connections, KEYS.keychain, KEYS.secrets],
  });

const READS = { reads: [KEYS.connections, KEYS.secrets] };
export const useCreateApp = () => useChange((app: NewOAuthApp) => loft["connections.createApp"](app), READS);
export const useSaveService = () => useChange((other: OtherService) => loft["connections.saveService"](other), READS);
export const useChangeApp = () => useChange((app: ChangeOAuthApp) => loft["connections.changeApp"](app), READS);
export const useRemoveApp = () => useChange((id: OAuthAppId) => loft["connections.removeApp"]({ id }), READS);
