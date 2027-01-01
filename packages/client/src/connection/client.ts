import type { AuthStatus } from "@loft/domain/Auth";
import { CookieApi } from "@loft/domain/CookieApi";
import { ServerAway } from "@loft/plugin/client/ask";
import { QueryClient, queryOptions } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpApiClient from "effect/http-api/HttpApiClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { noteAnswer } from "#/connection/connection.ts";
import { KEYS } from "#/connection/keys.ts";
import { here, sessionOf, tellUnread } from "#/connection/place.ts";

const SESSION_OVER = 401;

/** Has all requests go to the server, whose paths they have, and those of an app with its session. */
export const toServer = <E, R>(client: HttpClient.HttpClient.With<E, R>) =>
  HttpClient.mapRequestEffect(client, (asked) =>
    Effect.map(here, (place) =>
      asked.pipe(HttpClientRequest.prependUrl(place.address), HttpClientRequest.setHeaders(sessionOf(place))),
    ),
  );

export const client = Effect.runSync(
  HttpApiClient.make(CookieApi, {
    transformClient: (plain) => HttpClient.tap(toServer(plain), ({ status }) => Effect.sync(() => noteStatus(status))),
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

/** As `orAway`, for what needs the cookie. */
export const orUnread = <A, E>(effect: Effect.Effect<A, E | HttpClientError.HttpClientError>) =>
  effect.pipe(
    Effect.tapError((error) => (Schema.isSchemaError(error) ? Effect.sync(tellUnread) : Effect.void)),
    Effect.catchTag("HttpClientError", (cause) =>
      Effect.fail(
        HttpClientError.isHttpClientError(cause) && cause.reason._tag === "TransportError"
          ? new ServerAway({ cause })
          : cause,
      ),
    ),
  );
export const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(orUnread(effect));

export const authQuery = queryOptions({
  queryKey: KEYS.auth,
  // An address that swallows what is sent to it, as behind a VPN that is off, would hold up all that wait for this.
  queryFn: () => run(client.auth.status().pipe(Effect.timeout("10 seconds"))),
  staleTime: Infinity,
  // Another tab may have signed in or out meanwhile.
  refetchOnWindowFocus: "always",
  // Until the server is there. Later `checkSession` asks, as often as somebody wants to connect.
  retry: (): boolean => queryClient.getQueryData<AuthStatus>(KEYS.auth) === undefined,
  retryDelay: 1000,
});

const isSignedIn = () => queryClient.getQueryData(authQuery.queryKey)?.state === "signedIn";
/** Whether nobody is, as far as it is known already. */
export const isSignedOut = (): boolean => queryClient.getQueryData(authQuery.queryKey) !== undefined && !isSignedIn();

export const queryClient: QueryClient = new QueryClient({
  // What failed since the session is over would only fail again.
  defaultOptions: {
    queries: {
      retry: (failures) => isSignedIn() && failures < 3,
      // A browser may take itself for offline, and the server is there all the same.
      networkMode: "always",
      refetchOnReconnect: true,
    },
    mutations: { networkMode: "always" },
  },
});

/** Shows the app or the sign-in page, whichever is right from now on. */
export function setSignedIn(signedIn: boolean): void {
  queryClient.setQueryData(authQuery.queryKey, (status): AuthStatus => ({
    passkeys: status?.passkeys ?? false,
    state: signedIn ? "signedIn" : "signedOut",
  }));
}

export function noteStatus(status: number): void {
  noteAnswer();
  if (status === SESSION_OVER) {
    setSignedIn(false);
  }
}

/** Asks the server at once, and not only when it would be asked next. */
export const tryConnecting = (): void => {
  void queryClient.refetchQueries({ queryKey: authQuery.queryKey }, { cancelRefetch: true });
};

/** Asks whether one is still signed in here. Without an answer, all stays as it is. */
export const checkSession = (): Promise<unknown> =>
  // Many ask at once when the server goes away.
  queryClient.refetchQueries({ queryKey: authQuery.queryKey }, { cancelRefetch: false });
