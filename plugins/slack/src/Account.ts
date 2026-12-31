import { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import * as Schema from "effect/Schema";

/** The page of the settings that has them: the plugin's own is that of its bots. */
export const ACCOUNTS = PluginId.make("slack-account");

/** What the keychain calls Slack, as something that a person signs in to. */
export const SERVICE = "slack";

export const AccountId = Schema.String.pipe(Schema.brand("slack/AccountId"));
export type AccountId = typeof AccountId.Type;

/** The person in a workspace of Slack: agents read what they see there. */
export const Account = Schema.Struct({
  id: AccountId,
  /** By which settings and agents speak of it: `slack/harbour`. */
  name: Schema.String,
  /** What the workspace is called, and where it is: `https://harbour.slack.com/`. */
  team: Schema.String,
  url: Schema.String,
  /** What the person is called there. */
  person: Schema.String,
  /** A token of theirs. */
  credential: CredentialRef,
  /** Whether agents may read direct chats too, also those of several people. */
  readsDirect: Schema.Boolean,
});
export type Account = typeof Account.Type;

/** A channel that the person is in, by which a link to something there says where it leads. */
export const NamedChannel = Schema.Struct({
  /** Of the workspace, as links have it: `harbour.slack.com`. */
  host: Schema.String,
  id: Schema.String,
  name: Schema.String,
});
export type NamedChannel = typeof NamedChannel.Type;

export const AddAccount = Schema.Struct({ credential: CredentialRef, readsDirect: Schema.Boolean });
export type AddAccount = typeof AddAccount.Type;
export const ChangeAccount = Schema.Struct({ id: AccountId, readsDirect: Schema.Boolean });
export type ChangeAccount = typeof ChangeAccount.Type;
