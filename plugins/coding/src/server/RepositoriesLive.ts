import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { query } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AccountId, ForgeProblem, accountName } from "../contract/Forge.ts";
import type { Access, Account, RepositoryChoice, RepositoryRef } from "../contract/Forge.ts";
import { Accounts } from "../contract/Accounts.ts";
import { Repositories } from "./Repositories.ts";

/** After this time it is asked again whether an account sees what it did not, if no other does either. */
const BELIEVED = "1 minute";
/** The same of whether one may write by now that could only read, for who looks at a page there. */
const HOLDS = "1 hour";

const Row = Schema.Struct({
  accountId: AccountId,
  access: Schema.Literals(["write", "read", "none"]),
  /** Milliseconds since the epoch at which a person chose it. */
  chosenAt: Schema.NullOr(Schema.Finite),
  isOld: Schema.Boolean,
  isPast: Schema.Boolean,
});
type Row = typeof Row.Type;
const asRows = rows(Row);

/** The best one first. An account that its host does not let in now comes last, but keeps what it had. */
const ranked = (accounts: ReadonlyArray<Account>, known: ReadonlyArray<Row>) =>
  accounts
    .flatMap((account) => {
      const row = known.find(({ accountId }) => accountId === account.id);
      return row === undefined || row.access === "none" ? [] : [{ account, row }];
    })
    .toSorted(
      (one, other) =>
        Number(one.account.problem !== null) - Number(other.account.problem !== null) ||
        (other.row.chosenAt ?? 0) - (one.row.chosenAt ?? 0) ||
        Number(one.row.access !== "write") - Number(other.row.access !== "write"),
    );

export const makeRepositories = Effect.fn("makeRepositories")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const accounts = yield* Accounts;

  const known = (repository: string) =>
    Effect.flatMap(now, (time) =>
      sql`
        SELECT DISTINCT ON (account_id) account_id::text AS "accountId", access,
          (extract(epoch FROM chosen_at) * 1000)::float8 AS "chosenAt",
          asked_at < ${time} - ${BELIEVED}::interval AS "isOld",
          asked_at < ${time} - ${HOLDS}::interval AS "isPast"
        FROM plugin_coding.repositories WHERE lower(repository) = lower(${repository})
        ORDER BY account_id, asked_at DESC
      `.pipe(asRows, query),
    );

  /** Asks the host what the account may do there, and remembers it. */
  const askAccess = Effect.fn("Repositories.askAccess")(function* ({ accountId, repository }: RepositoryRef) {
    const access = yield* accounts
      .ask(accountId, (adapter, host) => adapter.access({ ...host, repository }))
      .pipe(
        Effect.catchReasons("ForgeProblem", {
          Forbidden: () => Effect.succeed<Access>("none"),
          Missing: () => Effect.succeed<Access>("none"),
        }),
      );
    yield* query(sql`
      INSERT INTO plugin_coding.repositories (account_id, repository, access, asked_at)
      -- The account may be gone by now.
      SELECT id, coalesce((
        SELECT had.repository FROM plugin_coding.repositories had
        WHERE had.account_id = accounts.id AND lower(had.repository) = lower(${repository})
        ORDER BY had.asked_at DESC LIMIT 1
      ), ${repository}), ${access}, ${yield* now} FROM plugin_coding.accounts WHERE id = ${uuid(accountId)}
      ON CONFLICT (account_id, repository) DO UPDATE SET access = excluded.access, asked_at = excluded.asked_at
    `);
    return access;
  });

  const choice = Effect.fn("Repositories.choice")(function* (
    { address, repository }: Pick<RepositoryChoice, "address" | "repository">,
    among: ReadonlyArray<Account>,
  ) {
    const there = among.filter((account) => account.address === address);
    const before = yield* known(repository);
    const [first] = ranked(there, before);
    const isOpen =
      first === undefined ||
      first.account.problem !== null ||
      (first.row.access !== "write" && first.row.chosenAt === null);
    const toAsk = !isOpen
      ? []
      : there.filter(({ id, problem }) => {
          const row = before.find(({ accountId }) => accountId === id);
          return row === undefined
            ? first === undefined || problem === null
            : first === undefined && row.access === "none" && row.isOld;
        });
    const problems = yield* Effect.forEach(
      toAsk,
      ({ id }) =>
        askAccess({ accountId: id, repository }).pipe(
          Effect.as([]),
          Effect.catchTag("ForgeProblem", ({ message }) => Effect.succeed([message])),
        ),
      { concurrency: "unbounded" },
    );
    const found = toAsk.length === 0 ? before : yield* known(repository);
    const [best] = ranked(there, found);
    const [unanswered] = problems.flat();
    const { host } = new URL(address);
    const names = there.map(({ person }) => person.login).join(", ");
    return {
      address,
      repository,
      accountId: best?.account.id ?? null,
      accounts: there.map(({ id }) => ({
        id,
        access: found.find(({ accountId }) => accountId === id)?.access ?? ("unknown" as const),
      })),
      problem:
        best !== undefined
          ? null
          : unanswered !== undefined
            ? `It is not known yet which account can see ${repository} on ${host}. ${unanswered}`
            : there.length === 1
              ? `${names} on ${host} cannot see ${repository}, or it is not there.`
              : `None of the accounts on ${host} can see ${repository}, or it is not there. Asked were ${names}.`,
    } satisfies RepositoryChoice;
  });

  const accessThere = Effect.fn("Repositories.access")(function* (ref: RepositoryRef) {
    const row = (yield* known(ref.repository)).find(({ accountId }) => accountId === ref.accountId);
    return row === undefined || (row.access !== "write" && row.isPast)
      ? yield* Effect.orElseSucceed(askAccess(ref), (): Access => row?.access ?? "unknown")
      : row.access;
  });

  const using: Repositories["Service"]["using"] = Effect.fn("Repositories.using")((find, use) =>
    Effect.flatMap(find, (ref) => {
      const retry = Effect.fnUntraced(function* (_: ForgeProblem["reason"], problem: ForgeProblem) {
        // It may be the repository, or only what is in it. An account that is not let in was noted already.
        const access = yield* Effect.orElseSucceed(askAccess(ref), (): Access => "unknown");
        yield* Effect.logDebug("A host refused", { repository: ref.repository, access, error: problem });
        const other = yield* find;
        return other.accountId === ref.accountId ? yield* problem : yield* use(other);
      });

      return use(ref).pipe(Effect.catchReasons("ForgeProblem", { SignIn: retry, Forbidden: retry, Missing: retry }));
    }),
  );

  const look = Effect.fnUntraced(function* (ref: RepositoryRef) {
    return yield* Effect.asVoid(askAccess(ref));
  });

  const choose = Effect.fn("Repositories.choose")(function* (ref: RepositoryRef) {
    const { accountId, repository } = ref;
    if ((yield* askAccess(ref)) === "none") {
      const account = (yield* accounts.list).find(({ id }) => id === accountId);
      return yield* new ForgeProblem({
        reason: { _tag: "Refused" },
        detail: `${account === undefined ? "The account" : accountName(account)} cannot see ${repository}`,
      });
    }
    yield* query(sql`
      UPDATE plugin_coding.repositories SET chosen_at = ${yield* now}
      WHERE account_id = ${uuid(accountId)} AND lower(repository) = lower(${repository})
    `);
  });

  return Repositories.of({ access: accessThere, choice, using, look, choose });
});

export const RepositoriesLive = Layer.effect(Repositories, makeRepositories());
