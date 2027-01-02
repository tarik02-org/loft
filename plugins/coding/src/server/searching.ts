import { Rejected } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import { Sources, makeSource } from "@loft/plugin-automation/contract/Sources";
import type { Thing } from "@loft/plugin-automation/contract/Sources";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { SEARCH, Search } from "../Search.ts";
import { Accounts } from "../contract/Accounts.ts";
import type { Found } from "../contract/Adapters.ts";
import { accountName, nameOf } from "../contract/Forge.ts";
import type { Account, Forge, ForgeProblem, ItemRef } from "../contract/Forge.ts";
import { Forges } from "./Forges.ts";
import { Links } from "./Links.ts";
import { makeMeaning } from "./meaning.ts";

/** What an agent writes: an account by its name, if it says any. */
const Written = Schema.Struct({ search: Schema.NonEmptyString, account: Schema.optionalKey(Schema.String) });
const decodeWritten = Schema.decodeUnknownEffect(Written);

const toRejected = ({ reason, detail }: ForgeProblem) =>
  new Rejected({ reason: { _tag: reason._tag === "Refused" ? "Invalid" : "Unavailable" }, detail });

/** What automations may look at: a search of a host. */
export const makeSearch = Effect.fn("makeSearch")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  const links = yield* Links;
  const meant = yield* makeMeaning();

  const thingOf = (account: Account, forge: Forge | undefined, found: Found): Thing => {
    const { id, kind, repository, number, url, title, author, labels } = found;
    const ref: ItemRef = { accountId: account.id, repository, kind, number };
    return {
      id: `${new URL(account.address).host} ${kind} ${id}`,
      about: {
        [kind === "pull" ? (forge?.pull?.name ?? "pull request") : "issue"]: nameOf(ref, forge),
        url,
        title,
        by: author?.login ?? null,
        labels: labels.map(({ name }) => name),
      },
      begun: (threadId) =>
        Effect.ignore(links.add(threadId, ref, "agent"), {
          log: "Debug",
          message: "What came into a search was not linked",
        }),
    };
  };

  return makeSource({
    id: SEARCH,
    cause: "something came into a search",
    form: Search,
    wants: Effect.map(forges.adapters, (adapters) =>
      [
        "`{ search, account }`, for issues and pull requests: a search in the words of the host, and an `account` only if it matters which.",
        ...Array.from(adapters.values()).flatMap(({ forge: { name, searchedBy } }) =>
          searchedBy === undefined ? [] : [`${name} (${searchedBy.name}): \`${searchedBy.example}\`.`],
        ),
      ].join(" "),
    ),
    read: Effect.fnUntraced(function* (written) {
      const { search, account } = yield* Effect.catchTag(
        decodeWritten(written),
        "SchemaError",
        () => new Rejected({ reason: { _tag: "Invalid" }, detail: "`wanted` is `{ search, account }`, both texts" }),
      );
      const { id } = yield* Effect.catchTag(meant.host("searches", account), "ForgeProblem", toRejected);
      return { accountId: id, query: search };
    }),
    describe: Effect.fnUntraced(function* ({ accountId, query }) {
      const account = (yield* accounts.list).find(({ id }) => id === accountId);
      return account === undefined ? query : `${query} (${accountName(account)})`;
    }),
    look: Effect.fnUntraced(function* ({ accountId, query }: Search, projectId: ProjectId) {
      const account = (yield* accounts.reachableIn(projectId)).find(({ id }) => id === accountId);
      if (account === undefined) {
        const known = (yield* accounts.list).find(({ id }) => id === accountId);
        return yield* new Rejected({
          reason: { _tag: "Unavailable" },
          detail:
            known === undefined
              ? "The account that searches was removed"
              : `${accountName(known)} is not for this project now`,
        });
      }
      const forge = (yield* forges.adapters).get(account.kind)?.forge;
      const found = yield* Effect.catchTag(
        accounts.askSearches(accountId, (searches, host) => searches.all(host, query)),
        "ForgeProblem",
        toRejected,
      );
      return found.map((one) => thingOf(account, forge, one));
    }),
  });
});

/** Lets automations begin with what comes into a search. */
export const searching = Sources.addMadeWhileThere(makeSearch());
