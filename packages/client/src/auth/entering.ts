import type * as Domain from "@loft/domain/Auth";
import { useMutation, useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { authQuery, client, queryClient, run, setSignedIn } from "#/connection/client.ts";
import { here } from "#/connection/place.ts";

// The way in. It comes to who is not signed in, before all else: what is only for within is in `auth.ts`.

export const useAuthStatus = () => useQuery(authQuery);

const useEnter = <Input>(enter: (input: Input) => Promise<void>) =>
  useMutation({
    mutationFn: enter,
    onSuccess: () => {
      setSignedIn(true);
      // It also tells whether there are passkeys.
      return queryClient.invalidateQueries({ queryKey: authQuery.queryKey });
    },
  });
export const useSetUp = () => useEnter((payload: Domain.SetUp) => run(client.auth.setUp({ payload })));
export const useSignIn = () => useEnter((payload: Domain.SignIn) => run(client.auth.signIn({ payload })));
export const askPasskey = Effect.gen(function* () {
  const { passkeys } = yield* here;
  const { challenge, host: rpId } = yield* client.auth.challenge();
  return yield* passkeys.ask({ challenge, rpId });
});
export const usePasskeySignIn = () =>
  useEnter<void>(() => run(Effect.flatMap(askPasskey, (payload) => client.auth.signInWithPasskey({ payload }))));
