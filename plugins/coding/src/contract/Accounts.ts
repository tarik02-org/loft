import type { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { ForgeAdapter, Host, Issues, PullRequests, Repos, Searches, Tracking } from "./Adapters.ts";
import { Account } from "./Forge.ts";
import type { AccountId, AddAccount, ForgeKind, ForgeProblem, HostSite, OpenSite } from "./Forge.ts";

type Ask<Of> = <A>(
  id: AccountId,
  use: (of: Of, host: Host) => Effect.Effect<A, ForgeProblem>,
  /** The thread that it is for, if it is for one. */
  threadId?: ThreadId,
) => Effect.Effect<A, ForgeProblem>;

export interface AccountHere extends Account {
  /** Whether settings say that it is the one that is meant of its kind. */
  readonly isMain: boolean;
}

const { id, kind, name, credential } = Account.fields;
/** What an account needs, also if nothing else of it can be read. */
export const AccountUse = Schema.Struct({ id, kind, name, credential });
export type AccountUse = typeof AccountUse.Type;

export const NOT_READ = "The stored settings of this account can't be read";

/** Whom Loft is on hosts, and the one way to ask them something. */
export class Accounts extends Context.Service<
  Accounts,
  {
    /** Every one, to find those that cannot be read. */
    readonly all: Effect.Effect<ReadonlyArray<Account>>;
    /** Without those that cannot be read. One of them can be added again, and is as before then. */
    readonly list: Effect.Effect<ReadonlyArray<Account>>;
    /** Of every one, also those: whether something is still used is asked here. */
    readonly uses: Effect.Effect<ReadonlyArray<AccountUse>>;
    /** Those that the credentials' zones let threads of the project use. */
    readonly usableIn: (id: ProjectId) => Effect.Effect<ReadonlyArray<Account>>;
    /** Those that the agent of a thread has now, the main one of each kind of host first. */
    readonly hereIn: (id: ProjectId, threadId: ThreadId) => Effect.Effect<ReadonlyArray<AccountHere>>;
    /** Those that threads of the project have or could take: neither Off there nor sent away. */
    readonly reachableIn: (id: ProjectId) => Effect.Effect<ReadonlyArray<Account>>;
    /** Asks the host whose token it is, so one that does not work is not added. */
    readonly add: (account: AddAccount) => Effect.Effect<Account, ForgeProblem>;
    /**
     * Asks which hosts a sign-in opens now; none if it is of a single one. Accounts on those that it opens no more
     * have a problem from then on.
     */
    readonly sites: (
      kind: ForgeKind,
      credential: CredentialRef,
    ) => Effect.Effect<ReadonlyArray<HostSite>, ForgeProblem>;
    /** What the sign-ins of accounts opened besides when they were asked last. */
    readonly openSites: Effect.Effect<ReadonlyArray<OpenSite>>;
    readonly remove: (id: AccountId) => Effect.Effect<void>;
    /**
     * Those whose hosts take nothing more from them for now, and why. A host counts what each account asks, so the
     * others go on.
     */
    readonly resting: Effect.Effect<ReadonlyArray<{ readonly id: AccountId; readonly detail: string }>>;
    /**
     * Those whose hosts have said that no more is left than what looks leave to agents and people, and until when, in
     * milliseconds since the epoch.
     */
    readonly scarce: Effect.Effect<ReadonlyArray<{ readonly id: AccountId; readonly until: number | null }>>;
    /** How each does, by its ID, as far as this server knows: what it asked itself. */
    readonly statuses: Effect.Effect<ConnectionStatuses>;
    /** Asks the host whose account it is, if it has not said anything since this server runs. */
    readonly look: (id: AccountId) => Effect.Effect<void>;
    /** Remembers whether the host let us in, and leaves one alone that was asked too much, for as long as it says. */
    readonly ask: Ask<ForgeAdapter>;
    /** For a stream: signing in is not itself an answer from the host. */
    readonly signIn: (id: AccountId) => Effect.Effect<Host, ForgeProblem>;
    // The same for what only some hosts have. Others refuse it.
    readonly askIssues: Ask<Issues>;
    readonly askCode: Ask<PullRequests>;
    readonly askTracker: Ask<Tracking>;
    readonly askSearches: Ask<Searches>;
    readonly askRepos: Ask<Repos>;
  }
>()("coding/Accounts") {}
