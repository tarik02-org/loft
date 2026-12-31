import { Keychain } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { Account } from "../contract/Forge.ts";
import type { Login } from "./cloning.ts";

/** What Git signs in with as the account. */
export const loginOf = Effect.fnUntraced(function* ({ credential }: Pick<Account, "credential">) {
  const { token, username } = yield* (yield* Keychain).read(credential);
  // Hosts take any name beside a token.
  return { username: username ?? "oauth2", password: Redacted.value(token) } satisfies Login;
});
