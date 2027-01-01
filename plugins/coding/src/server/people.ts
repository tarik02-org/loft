import { metOnce, namesOf, withoutNames } from "@loft/domain/Who";
import type { Known, Met, Who } from "@loft/domain/Who";
import { PeopleProblem } from "@loft/plugin/server/People";
import type { PeopleAt, PeopleSource } from "@loft/plugin/server/People";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import type { Named, People } from "../contract/Adapters.ts";
import { accountsOf, isFor } from "../contract/Forge.ts";
import type { Account, AccountId, Forge, ForgeProblem, Person } from "../contract/Forge.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Forges } from "./Forges.ts";

type Where = Pick<Account, "kind" | "address">;

const hostOf = (address: string): string => new URL(address).host;
const placeOf = ({ placeOf: ask }: People, { address }: Where): Effect.Effect<string, ForgeProblem> =>
  ask === undefined ? Effect.succeed(address) : ask(address);

const knownAt = ({ kind, address }: Where, place: string, { id, isBot, ...names }: Named): Known => ({
  service: kind,
  place,
  id,
  ...namesOf(names),
  ...(place === address ? {} : { placeName: hostOf(address) }),
  ...(isBot === undefined ? {} : { isBot }),
});

/** Who hears of the people that hosts speak of. Nobody does while a person looks at something, and no agent. */
const Meeting = Context.Reference<((met: ReadonlyArray<Met>) => void) | undefined>(
  "@loft/plugin-coding/server/people/Meeting",
  { defaultValue: () => undefined },
);

/** Does something for an agent, and says whom that told of. */
export const meeting = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const met: Array<Met> = [];
    return effect.pipe(
      Effect.provideService(Meeting, (people) => {
        met.push(...people);
      }),
      Effect.map((answer) => ({ answer, people: metOnce(met) })),
    );
  });

/** Has it known whom an account was told of. No host is asked for that: it has said it already. */
export const makeMeet = Effect.fn("makeMeet")(function* () {
  const accounts = yield* Accounts;
  const forges = yield* Forges;
  return Effect.fnUntraced(function* (
    accountId: AccountId,
    people: ReadonlyArray<Person | null>,
    how: Met["how"] = "seen",
  ) {
    const tell = yield* Meeting;
    const account = tell === undefined ? undefined : (yield* accounts.list).find(({ id }) => id === accountId);
    const known = account === undefined ? undefined : (yield* forges.adapters).get(account.kind)?.people;
    if (tell === undefined || account === undefined || known === undefined) {
      return;
    }
    const place = yield* Effect.orElseSucceed(placeOf(known, account), () => undefined);
    if (place === undefined) {
      return;
    }
    tell(
      people.flatMap((person) => {
        if (person?.known === undefined) {
          return [];
        }
        const one = knownAt(account, place, { ...person.known, handle: person.login, name: person.name });
        return [{ ...(known.areNamesKept ? one : withoutNames(one)), how }];
      }),
    );
  });
});

/** The people of a kind of host, for whatever looks for people. */
export const makePeopleSource = Effect.fn("makePeopleSource")(function* (forge: Forge, people: People) {
  const accounts = yield* Accounts;
  const { confirmedAddress } = people;
  const list = Effect.map(accounts.list, (all) =>
    all.filter((account) => account.kind === forge.kind && isFor(account, forge)),
  );

  /** Asks with an account, once it is known within what its people have their IDs. */
  const asking = Effect.fnUntraced(function* <A>(
    { key }: PeopleAt,
    use: (place: string, account: Account) => Effect.Effect<A, ForgeProblem>,
  ) {
    const account = (yield* list).find(({ id }) => id === key);
    return account === undefined
      ? yield* new PeopleProblem({ detail: "The account was removed" })
      : yield* placeOf(people, account).pipe(
          Effect.flatMap((place) => use(place, account)),
          Effect.catchTag("ForgeProblem", ({ detail }) => new PeopleProblem({ detail })),
        );
  });

  return {
    service: forge.kind,
    name: accountsOf(forge),
    areNamesKept: people.areNamesKept,
    list: Effect.map(list, (all) =>
      all.map(({ id, address, credential, problem }) => ({ key: id, name: hostOf(address), credential, problem })),
    ),
    me: (at) =>
      asking(at, (place, account) =>
        Effect.map(
          accounts.ask(account.id, (adapter, host) => adapter.me(host)),
          ({ known, login, name }) =>
            known === undefined
              ? undefined
              : knownAt(account, place, { ...known, ...(people.areNamesKept ? { handle: login, name } : {}) }),
        ),
      ),
    lookUp: (at, who) =>
      asking(at, (place, account) =>
        // An ID is another's anywhere else.
        place === who.place
          ? accounts
              .ask(account.id, (_adapter, host) => people.lookUp(host, who.id))
              .pipe(
                Effect.map((named) => knownAt(account, place, named)),
                Effect.catchTag("ForgeProblem", (error) =>
                  error.reason === "Missing" ? Effect.undefined : Effect.fail(error),
                ),
              )
          : Effect.undefined,
      ),
    search: (at, words) =>
      asking(at, (place, account) =>
        Effect.map(
          accounts.ask(account.id, (_adapter, host) => people.search(host, words)),
          (found) => found.map((named) => knownAt(account, place, named)),
        ),
      ),
    write: (known, label) => people.write(known, label),
    ...(confirmedAddress === undefined
      ? {}
      : {
          confirmedAddress: (at: PeopleAt, who: Who) =>
            asking(at, (place, account) =>
              place === who.place
                ? Effect.map(
                    accounts.ask(account.id, (_adapter, host) => confirmedAddress(host, who.id)),
                    (address) => (address === undefined ? undefined : Redacted.make(address)),
                  )
                : Effect.undefined,
            ),
        }),
  } satisfies PeopleSource;
});
