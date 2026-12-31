import type { ConnectionStatuses } from "@loft/domain/ConnectionStatus";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Account, AccountId, AddAccount, ChangeAccount } from "../Account.ts";
import type { SlackProblem } from "../Workspace.ts";
import type { AsPerson } from "./asPerson.ts";

/** The person in workspaces of Slack, and the one way to ask something there as them. */
export class Accounts extends Context.Service<
  Accounts,
  {
    readonly list: Effect.Effect<ReadonlyArray<Account>>;
    /** Those that a person may use there: in its zone, whether they are there yet or not. The main one first. */
    readonly usableIn: (id: ProjectId) => Effect.Effect<ReadonlyArray<Account>>;
    /** Those that the agent of a thread has now. The main one first. */
    readonly hereIn: (id: ProjectId, threadId: ThreadId) => Effect.Effect<ReadonlyArray<Account>>;
    /** Asks Slack whose the token is and what it may do, so one that is not enough is not added. */
    readonly add: (wanted: AddAccount) => Effect.Effect<Account, SlackProblem>;
    readonly change: (wanted: ChangeAccount) => Effect.Effect<void, SlackProblem>;
    readonly rename: (id: AccountId, name: string) => Effect.Effect<void>;
    readonly remove: (id: AccountId) => Effect.Effect<void>;
    /** Fails for one that is gone or turned off. */
    readonly as: (id: AccountId) => Effect.Effect<AsPerson, SlackProblem>;
    /** How each does, as far as this server has asked by it. */
    readonly statuses: Effect.Effect<ConnectionStatuses>;
  }
>()("slack/Accounts") {}
