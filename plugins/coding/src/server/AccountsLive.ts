import { askedAnew } from "@loft/database/Moment";
import { addressOf } from "@loft/domain/Connection";
import { WELL, signInAgain } from "@loft/domain/ConnectionStatus";
import type { ConnectionState } from "@loft/domain/ConnectionStatus";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ThreadId } from "@loft/domain/Thread";
import { isOffText } from "@loft/domain/TurnedOff";
import type { ProjectId } from "@loft/domain/Project";
import { Self } from "@loft/plugin/Self";
import { Equipment } from "@loft/plugin/server/Equipment";
import { Keychain } from "@loft/plugin/server/Keychain";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { STATUSES } from "@loft/plugin/statuses";
import * as Iso from "@loft/utils/Iso";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Counting, Exhausted, Spending } from "../contract/Adapters.ts";
import type { Counted, ForgeAdapter, Host } from "../contract/Adapters.ts";
import { isScarce } from "../contract/counting.ts";
import { ForgeProblem } from "../contract/Forge.ts";
import type { Ability, Account, AccountId, AddAccount } from "../contract/Forge.ts";
import { Accounts, NOT_READ } from "../contract/Accounts.ts";
import { makeAccountStore } from "./accountStore.ts";
import { restAfter, restAt } from "./cooldowns.ts";
import { Forges } from "./Forges.ts";
import { makeOpenSites } from "./openSites.ts";

const MINUTE = Duration.toMillis(Duration.minutes(1));

const waiting = ({ address, person }: Pick<Account, "address" | "person">, until: number): string => {
  const [, time = ""] = /T(\d\d:\d\d)/.exec(Iso.of(until + MINUTE - 1)) ?? [];
  return `${new URL(address).host} takes no more requests from ${person.login} for now. Loft waits until ${time} UTC, and asks again then.`;
};

const offText = ({ address, person }: Pick<Account, "address" | "person">): string =>
  isOffText(`${person.login} on ${new URL(address).host}`);

export const makeAccounts = Effect.fn("makeAccounts")(function* () {
  const credentials = yield* Keychain;
  const equipment = yield* Equipment;
  const turnedOff = yield* TurnedOff;
  const forges = yield* Forges;
  const store = yield* makeAccountStore();
  const { uses, note } = store;
  const list = Effect.map(store.list, (all) =>
    all.map(({ restUntil: _until, restCount: _count, spent: _spent, ...account }): Account => account),
  );
  const { tell } = yield* Self;
  const liveness = makeLiveness<AccountId>(tell(STATUSES));
  /** What hosts have said last of how much an account may still ask, by the names of that. */
  const counted = new Map<AccountId, ReadonlyMap<string, Counted>>();
  // What was wrong before may be over by now, and is found out again.
  yield* store.forgetProblems;

  const signInOf = (credential: CredentialRef, threadId?: ThreadId) =>
    credentials
      .read(credential, threadId)
      .pipe(
        Effect.catchTag("CredentialMissing", ({ message }) =>
          Effect.fail(new ForgeProblem({ reason: { _tag: "SignIn" }, detail: message })),
        ),
      );

  const open = Effect.fnUntraced(function* ({ kind, address, credential }: AddAccount, threadId?: ThreadId) {
    const adapter = (yield* forges.adapters).get(kind);
    if (adapter === undefined) {
      return yield* new ForgeProblem({
        reason: { _tag: "Unavailable" },
        detail: `The plugin for ${kind} does not run`,
      });
    }
    const { token, username } = yield* signInOf(credential, threadId);
    return { adapter, host: { address, token, username } };
  });

  const find = Effect.fnUntraced(function* (id: AccountId) {
    // Another server, or another request, may have been refused just now.
    const account = (yield* askedAnew(store.list)).find((one) => one.id === id);
    if (account !== undefined) {
      return account;
    }
    const isThere = (yield* uses).some((one) => one.id === id);
    return yield* new ForgeProblem({
      reason: { _tag: "Missing" },
      detail: isThere ? `${NOT_READ}. Add it again` : "The account was removed",
    });
  });

  const available = Effect.fnUntraced(function* (id: AccountId) {
    const account = yield* find(id);
    if (yield* turnedOff.has(id)) {
      return yield* new ForgeProblem({ reason: { _tag: "Refused" }, detail: offText(account) });
    }
    const since = yield* Clock.currentTimeMillis;
    const rest = restAt(account, since);
    if (rest !== undefined) {
      return yield* new ForgeProblem({ reason: { _tag: "Busy" }, detail: waiting(account, rest) });
    }
    return { account, since };
  });

  const ask = Effect.fn("Accounts.ask")(function* <A>(
    id: AccountId,
    use: (adapter: ForgeAdapter, host: Host) => Effect.Effect<A, ForgeProblem>,
    threadId?: ThreadId,
  ) {
    const { account, since } = yield* available(id);
    const rest = (until: number) => store.rest(id, since, until);
    const { adapter, host } = yield* open(account, threadId);
    return yield* use(adapter, host).pipe(
      Effect.provideService(Exhausted, (until) => Effect.asVoid(rest(until))),
      Effect.provideService(Spending, {
        isSpent: (what) => Effect.map(Clock.currentTimeMillis, (now) => (account.spent[what] ?? 0) > now),
        spend: (what, until) => Effect.asVoid(store.spend(id, what, until)),
      }),
      Effect.provideService(Counting, (one) =>
        Effect.sync(() => {
          counted.set(id, new Map(counted.get(id)).set(one.name, one));
        }),
      ),
      Effect.tapError(({ reason, detail }) => (reason._tag === "SignIn" ? note(id, detail) : Effect.void)),
      Effect.catchReason("ForgeProblem", "Busy", (reason, { wait = 0 }) =>
        Effect.gen(function* () {
          const until = yield* rest(restAfter(account, yield* Clock.currentTimeMillis, wait));
          return yield* new ForgeProblem({ reason, detail: waiting(account, until) });
        }),
      ),
      Effect.tap(() => (account.restUntil === null ? Effect.void : store.endRest(id, since))),
      Effect.tap(() => (account.problem === null ? Effect.void : note(id, null))),
      // Last, as the app reads then what is remembered above.
      Effect.tap(() => liveness.heard(id)),
      Effect.tapError(({ reason, detail }) =>
        reason._tag === "Unavailable" ? liveness.down(id, detail) : liveness.heard(id),
      ),
    );
  });
  const sites = yield* makeOpenSites({ store, signInOf, ask });
  const askFor = <Name extends Ability, A>(
    name: Name,
    id: AccountId,
    use: (of: NonNullable<ForgeAdapter[Name]>, host: Host) => Effect.Effect<A, ForgeProblem>,
    threadId?: ThreadId,
  ) =>
    ask(
      id,
      (adapter, host) =>
        Effect.fromNullishOr(adapter[name]).pipe(
          Effect.catchTag(
            "NoSuchElementError",
            () =>
              new ForgeProblem({
                reason: { _tag: "Refused" },
                detail: `${adapter.forge.name} has nothing of the kind`,
              }),
          ),
          Effect.flatMap((of) => use(of, host)),
        ),
      threadId,
    );

  const allInAccounts = store.all;
  const sitesInAccounts = sites.look;
  const openSites = sites.unused;

  const usableIn = Effect.fn("Accounts.usableIn")(function* (projectId: ProjectId) {
    return yield* Effect.filter(yield* list, ({ id, credential }) =>
      Effect.flatMap(turnedOff.has(id), (off) =>
        off ? Effect.succeed(false) : credentials.isFor(credential, projectId),
      ),
    );
  });

  const hereIn = Effect.fn("Accounts.hereIn")(function* (projectId: ProjectId, threadId: ThreadId) {
    const all = yield* list;
    return (yield* equipment.here(projectId, threadId)).flatMap(({ row, isMain }) =>
      all.filter(({ id }) => id === row).map((account) => Object.assign({ isMain }, account)),
    );
  });

  const reachableIn = Effect.fn("Accounts.reachableIn")(function* (projectId: ProjectId) {
    const all = yield* list;
    return (yield* equipment.reachable(projectId)).flatMap(({ row }) => all.filter(({ id }) => id === row));
  });

  const add = Effect.fn("Accounts.add")(function* (given: AddAccount) {
    const account = { ...given, address: addressOf(given.address) ?? given.address };
    const { adapter, host } = yield* open(account);
    const known = { person: yield* adapter.me(host), opens: yield* adapter.opens?.(host) ?? Effect.succeed([]) };
    return { ...account, ...(yield* store.add(account, known)), ...known, problem: null };
  });

  const remove = Effect.fn("Accounts.remove")((id: AccountId) =>
    Effect.andThen(store.remove(id), turnedOff.forget(id)),
  );

  const statuses = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return (yield* store.list).map((account) => {
      const { id, problem } = account;
      const rest = restAt(account, now);
      const state: ConnectionState =
        problem !== null
          ? signInAgain(problem)
          : rest !== undefined
            ? { _tag: "Waits", says: "Rate limit", until: rest }
            : WELL;
      const limits = [...(counted.get(id)?.values() ?? [])].map(
        ({ name, ...amount }) => ({ name, value: { _tag: "Amount", ...amount } }) as const,
      );
      return { key: id, status: { state, facts: [...limits, ...liveness.factsOf(id, { heard: "Last answer" })] } };
    });
  });

  const scarce = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const adapters = yield* forges.adapters;
    return (yield* list).flatMap(({ id, kind }) => {
      const reserve = adapters.get(kind)?.code?.reserve ?? 0;
      const low = [...(counted.get(id)?.values() ?? [])].find((one) => isScarce(one, reserve, now));
      return low === undefined ? [] : [{ id, until: low.resetsAt }];
    });
  });

  const look = Effect.fn("Accounts.look")((id: AccountId) =>
    liveness.isKnown(id) ? Effect.void : Effect.ignore(ask(id, (adapter, host) => adapter.me(host))),
  );

  const resting = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const all = yield* Effect.forEach(yield* store.list, (account) =>
      Effect.map(turnedOff.has(account.id), (off) => {
        const rest = restAt(account, now);
        return off
          ? [{ id: account.id, detail: offText(account) }]
          : rest === undefined
            ? []
            : [{ id: account.id, detail: waiting(account, rest) }];
      }),
    );
    return all.flat();
  });

  const signIn = Effect.fnUntraced(function* (id: AccountId) {
    const { account } = yield* available(id);
    return (yield* open(account)).host;
  });

  const askIssues: Accounts["Service"]["askIssues"] = Effect.fn("Accounts.askIssues")((id, use, threadId) =>
    askFor("issues", id, use, threadId),
  );

  const askCode: Accounts["Service"]["askCode"] = Effect.fn("Accounts.askCode")((id, use, threadId) =>
    askFor("code", id, use, threadId),
  );

  const askTracker: Accounts["Service"]["askTracker"] = Effect.fn("Accounts.askTracker")((id, use, threadId) =>
    askFor("tracker", id, use, threadId),
  );

  const askSearches: Accounts["Service"]["askSearches"] = Effect.fn("Accounts.askSearches")((id, use, threadId) =>
    askFor("searches", id, use, threadId),
  );

  const askRepos: Accounts["Service"]["askRepos"] = Effect.fn("Accounts.askRepos")((id, use, threadId) =>
    askFor("repos", id, use, threadId),
  );

  return Accounts.of({
    all: allInAccounts,
    list,
    uses,
    sites: sitesInAccounts,
    openSites,
    usableIn,
    hereIn,
    reachableIn,
    add,
    remove,
    statuses,
    scarce,
    look,
    resting,
    ask,
    signIn,
    askIssues,
    askCode,
    askTracker,
    askSearches,
    askRepos,
  });
});

export const AccountsLive = Layer.effect(Accounts, makeAccounts());
