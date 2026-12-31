import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { ConnectionStatuses } from "@loft/domain/ConnectionStatus";

import { Account, AccountId, AddAccount, ChangeAccount, NamedChannel } from "./Account.ts";
import { Draft, SaveWorkspace, SlackProblem, Workspace, WorkspaceId } from "./Workspace.ts";

/** What the app asks of the plugin. It never gets a token of Slack, nor what its requests are signed with. */
export class SlackRpcs extends RpcGroup.make(
  Rpc.make("workspaces", { success: Schema.Array(Workspace) }),
  Rpc.make("draft", { success: Draft }),
  /** Asks Slack first whether all of it fits together. */
  Rpc.make("save", { payload: SaveWorkspace, success: Workspace, error: SlackProblem }),
  /** The app stays in Slack: who made it deletes it there. */
  Rpc.make("remove", { payload: { id: WorkspaceId } }),
  Rpc.make("accounts", { success: Schema.Array(Account) }),
  Rpc.make("statuses", { success: ConnectionStatuses }),
  Rpc.make("addAccount", { payload: AddAccount, success: Account, error: SlackProblem }),
  Rpc.make("changeAccount", { payload: ChangeAccount, error: SlackProblem }),
  Rpc.make("removeAccount", { payload: { id: AccountId } }),
  /** Of all accounts that answer. The app asks once, as soon as it draws a link to Slack. */
  Rpc.make("channels", { success: Schema.Array(NamedChannel) }),
) {}
