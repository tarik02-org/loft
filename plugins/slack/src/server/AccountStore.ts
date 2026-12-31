import type { Stored } from "@loft/database/Store";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import { Account } from "../Account.ts";
import type { AccountId } from "../Account.ts";

/** One as it is kept, with Slack's own IDs of the workspace and of the person. */
export const StoredAccount = Schema.Struct({ ...Account.fields, teamId: Schema.String, userId: Schema.String });
export type StoredAccount = typeof StoredAccount.Type;

/** The table `accounts`: it asks nobody. */
export class AccountStore extends Context.Service<
  AccountStore,
  {
    /** The first one that was added goes first. */
    readonly all: Stored<ReadonlyArray<StoredAccount>>;
    /** Of one person in a workspace there is one: added again, it keeps its ID and its name. Answers what these are. */
    readonly add: (account: Omit<StoredAccount, "id">) => Stored<Pick<StoredAccount, "id" | "name">>;
    readonly rename: (id: AccountId, name: string) => Stored<void>;
    readonly setReadsDirect: (id: AccountId, readsDirect: boolean) => Stored<void>;
    /** Answers what it was called; nothing if there was none. */
    readonly remove: (id: AccountId) => Stored<string | undefined>;
  }
>()("slack/AccountStore") {}
