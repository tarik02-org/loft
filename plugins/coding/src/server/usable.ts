import { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";

import { ForgeProblem, accountName, isFor } from "../contract/Forge.ts";
import type { Ability } from "../contract/Forge.ts";
import { Accounts } from "../contract/Accounts.ts";
import type { AccountHere } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";
import { abilitiesOf } from "./abilities.ts";

export const refused = (detail: string) => new ForgeProblem({ reason: { _tag: "Refused" }, detail });

/** What an agent is told that has no host with what it needs. */
const NONE: Readonly<Record<Ability, string>> = {
  issues: "Loft has no account on a host with issues that this conversation may use",
  code: "Loft has no account on a host with pull requests that this conversation may use",
  tracker: "Loft has no account on an issue tracker that this conversation may use",
  searches: "Loft has no account on a host that can be searched that this conversation may use",
  repos: "Loft has no account on a host of repositories that this conversation may use",
};

/** Whether an account is meant by what an agent wrote: `ann`, `ann on github.com`, or its name. */
const goesBy = (account: AccountHere, name: string): boolean => {
  const full = accountName(account);
  const { login } = account.person;
  return [login, full, full.replace(" on ", "@"), account.name, `${account.kind}/${account.name}`].some(
    (one) => one.toLowerCase() === name.trim().toLowerCase(),
  );
};

/** Finds the accounts that an agent can do something with, or those of them that it named. */
export const makeUsable = Effect.fn("makeUsable")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;

  return Effect.fnUntraced(function* (wants: Ability | undefined, name: string | undefined) {
    const { projectId, threadId } = yield* Caller;
    const adapters = yield* forges.adapters;
    const all = (yield* accounts.hereIn(projectId, threadId)).filter((account) => {
      const adapter = adapters.get(account.kind);
      return (
        adapter !== undefined &&
        isFor(account, adapter.forge) &&
        (wants === undefined || abilitiesOf(adapter).includes(wants))
      );
    });
    if (all.length === 0) {
      return yield* refused(wants === undefined ? "Loft has no account that this conversation may use" : NONE[wants]);
    }
    const found = name === undefined ? all : all.filter((account) => goesBy(account, name));
    return found.length > 0
      ? found
      : yield* refused(
          `There is no account "${name}" for this conversation. There are: ${all.map(accountName).join(", ")}.`,
        );
  });
});
