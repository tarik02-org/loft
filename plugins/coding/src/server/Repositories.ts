import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { ForgeProblem } from "../contract/Forge.ts";
import type { Access, Account, RepositoryChoice, RepositoryRef } from "../contract/Forge.ts";

/** The repository with the account that was found for it, if there is one. */
export const refOf = ({
  accountId,
  repository,
  problem,
}: RepositoryChoice): Effect.Effect<RepositoryRef, ForgeProblem> =>
  accountId === null
    ? Effect.fail(new ForgeProblem({ reason: { _tag: "Missing" }, detail: problem ?? "" }))
    : Effect.succeed({ accountId, repository });

/** Finds out which account to use for a repository, and remembers it. */
export class Repositories extends Context.Service<
  Repositories,
  {
    /**
     * Of these accounts, the one that a person chose, or one that may write, or one that can see it. Hosts are asked
     * only while that is open. One that does not answer now has not said that it cannot be seen.
     */
    readonly choice: (
      at: Pick<RepositoryChoice, "address" | "repository">,
      among: ReadonlyArray<Account>,
    ) => Effect.Effect<RepositoryChoice>;
    /**
     * What the account may do there, as its host said it last. It is asked if it never was, and now and then of one that
     * may not write, as somebody may have let it.
     */
    readonly access: (ref: RepositoryRef) => Effect.Effect<Access>;
    /** Asks what the account may do there, whatever was known: it may have been made just now. */
    readonly look: (ref: RepositoryRef) => Effect.Effect<void, ForgeProblem>;
    /** Takes the account from now on, wherever it may be used. It has to see the repository. */
    readonly choose: (ref: RepositoryRef) => Effect.Effect<void, ForgeProblem>;
    /**
     * Does something with the account that is found. If the host does not let that one any more, another one is looked
     * for, and it is done with that.
     */
    readonly using: <Ref extends RepositoryRef, A, R, R2>(
      find: Effect.Effect<Ref, ForgeProblem, R>,
      use: (ref: Ref) => Effect.Effect<A, ForgeProblem, R2>,
    ) => Effect.Effect<A, ForgeProblem, R | R2>;
  }
>()("@loft/plugin-coding/server/Repositories") {}
