import { ask, makeAtomically } from "@loft/database/Store";
import { WELL, signInAgain } from "@loft/domain/ConnectionStatus";
import { isOffText } from "@loft/domain/TurnedOff";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Self } from "@loft/plugin/Self";
import { Equipment, instanceName } from "@loft/plugin/server/Equipment";
import type { Keychain } from "@loft/plugin/server/Keychain";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { STATUSES } from "@loft/plugin/statuses";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AccountId, ACCOUNTS } from "../Account.ts";
import type { Account, AddAccount, ChangeAccount } from "../Account.ts";
import { PLUGIN, SlackProblem } from "../Workspace.ts";
import { Accounts } from "./Accounts.ts";
import { AccountStore } from "./AccountStore.ts";
import type { StoredAccount } from "./AccountStore.ts";
import { makeAsPerson } from "./asPerson.ts";
import type { Heard } from "./asPerson.ts";
import { checkPerson } from "./checking.ts";
import type { SlackHttp } from "./slackHttp.ts";

const MOST = 100;
/** Anew once somebody signs in again. */
const keyOf = ({ id, credential }: StoredAccount): string => `${id} ${credential}`;
const removed = () => new SlackProblem({ detail: "This account of Slack was removed from the settings" });

export const makeAccounts = Effect.fn("makeAccounts")(function* () {
  const store = yield* AccountStore;
  const atomically = yield* makeAtomically();
  const equipment = yield* Equipment;
  const turnedOff = yield* TurnedOff;
  const services = yield* Effect.context<Keychain | SlackHttp>();
  const { tell } = yield* Self;
  const liveness = makeLiveness<AccountId>(tell(STATUSES));
  /** Those whose token Slack did not take when it was asked last, with what it said. */
  const refusing = new Map<AccountId, string>();

  const stored = ask(store.all);
  const list = Effect.map(stored, (all) =>
    all.map(({ teamId: _teamId, userId: _userId, ...account }): Account => account),
  );

  const hear = (id: AccountId) =>
    Effect.fnUntraced(function* (heard: Heard) {
      if (heard._tag === "Refused") {
        refusing.set(id, heard.why);
      } else if (heard._tag === "Took") {
        refusing.delete(id);
      }
      yield* heard._tag === "Silent" ? liveness.down(id, heard.why) : liveness.heard(id);
    });
  const people = yield* Cache.make({
    capacity: MOST,
    timeToLive: Duration.infinity,
    lookup: Effect.fnUntraced(function* (key: string) {
      const account = (yield* stored).find((one) => keyOf(one) === key);
      return account === undefined
        ? yield* removed()
        : yield* Effect.provideContext(makeAsPerson(account, hear(account.id)), services);
    }),
  });

  const check = ({ credential, readsDirect }: Pick<Account, "credential" | "readsDirect">) =>
    Effect.provideContext(checkPerson(credential, { readsDirect }), services);

  const usableIn = Effect.fn("Accounts.usableIn")(function* (projectId: ProjectId) {
    const all = yield* list;
    return (yield* equipment.within(projectId)).flatMap(({ row }) => all.filter(({ id }) => id === row));
  });

  const hereIn = Effect.fn("Accounts.hereIn")(function* (projectId: ProjectId, threadId: ThreadId) {
    const all = yield* list;
    return (yield* equipment.here(projectId, threadId)).flatMap(({ row }) => all.filter(({ id }) => id === row));
  });

  const add = Effect.fn("Accounts.add")(function* (wanted: AddAccount) {
    const person = yield* check(wanted);
    const taken = (yield* list).map(({ name }) => name);
    const row = yield* ask(store.add({ ...wanted, ...person, name: instanceName(person.team, taken) }));
    const { teamId: _teamId, userId: _userId, ...shown } = person;
    return { ...wanted, ...shown, ...row };
  });

  const change = Effect.fn("Accounts.change")(function* ({ id, readsDirect }: ChangeAccount) {
    const account = (yield* list).find((one) => one.id === id);
    if (account === undefined) {
      return yield* removed();
    }
    // Slack may not have been asked for these when the app was installed.
    yield* readsDirect ? check({ ...account, readsDirect }) : Effect.void;
    return yield* ask(store.setReadsDirect(id, readsDirect));
  });

  const rename = Effect.fn("Accounts.rename")(function* (id: AccountId, name: string) {
    yield* ask(store.rename(id, name));
  });

  const remove = Effect.fn("Accounts.remove")(function* (id: AccountId) {
    // Together, or another one could have the name in between, and what is said of it would be forgotten.
    yield* store.remove(id).pipe(
      Effect.flatMap((name) => (name === undefined ? Effect.void : equipment.forget({ kind: PLUGIN, name }))),
      atomically,
      ask,
    );
    yield* turnedOff.forget(id, ACCOUNTS);
  });

  const as = Effect.fn("Accounts.as")(function* (id: AccountId) {
    const account = (yield* stored).find((one) => one.id === id);
    if (account === undefined) {
      return yield* removed();
    }
    if (yield* turnedOff.has(id, ACCOUNTS)) {
      return yield* new SlackProblem({ detail: isOffText(`Slack in ${account.team}`) });
    }
    return yield* Cache.get(people, keyOf(account));
  });

  const statuses = Effect.map(list, (all) =>
    all.map(({ id }) => {
      const problem = refusing.get(id);
      return {
        key: id,
        status: {
          state: problem === undefined ? WELL : signInAgain(problem),
          facts: liveness.factsOf(id, { heard: "Last answer" }),
        },
      };
    }),
  );

  return Accounts.of({ list, usableIn, hereIn, add, change, rename, remove, as, statuses });
});

export const AccountsLive = Layer.effect(Accounts, makeAccounts());

/** What threads can work with. */
export const accountInstances = Equipment.addMade(
  Effect.map(Accounts, ({ list, rename }) => ({
    list: Effect.map(list, (all) =>
      all.map(({ id, name, credential, team, person }) => ({
        kind: PLUGIN,
        kindName: "Slack account",
        name,
        about: `Slack in ${team}, as the person themselves (${person})`,
        shownAs: `${team} · ${person}`,
        credential,
        problem: null,
        row: id,
        page: ACCOUNTS,
      })),
    ),
    rename: (row, name) => rename(AccountId.make(row), name),
  })),
);
