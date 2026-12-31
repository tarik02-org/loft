import * as ErrorText from "@loft/utils/ErrorText";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type * as SqlClient from "effect/sql/SqlClient";

import { makeLeftCallStore } from "./agent/LeftCallStoreLive.ts";
import { makeContextStore } from "./context/ContextStoreLive.ts";
import { storedCredentials } from "./credentials/CredentialStoreLive.ts";
import { makeComputerStore } from "./environments/ComputerStoreLive.ts";
import { makeMachineStore } from "./environments/MachineStoreLive.ts";
import { makeSubscriptionStore } from "./events/SubscriptionStoreLive.ts";
import { makeAttachmentStore } from "./files/AttachmentStoreLive.ts";
import { makeStoredFileStore } from "./files/StoredFileStoreLive.ts";
import { makeUploadStore } from "./files/UploadStoreLive.ts";
import { makeWorkspaceFileStore } from "./files/WorkspaceFileStoreLive.ts";
import { makeFolderStore } from "./folders/FolderStoreLive.ts";
import { makeToldFolderStore } from "./folders/ToldFolderStoreLive.ts";
import { makeBranchStore } from "./history/BranchStoreLive.ts";
import { makeItemStore } from "./history/ItemStoreLive.ts";
import { makeSessionStore } from "./history/SessionStoreLive.ts";
import { makeThreadInbox } from "./history/ThreadInboxLive.ts";
import { makeThreadStore } from "./history/ThreadStoreLive.ts";
import { makeTurnStore } from "./history/TurnStoreLive.ts";
import { InstanceNamesLive } from "./catalog/InstanceNamesLive.ts";
import { makeAnsweredServerStore } from "./mcp/AnsweredServerStoreLive.ts";
import { makeMcpRegistry } from "./mcp/McpRegistryLive.ts";
import { makeThreadServerStore } from "./mcp/ThreadServerStoreLive.ts";
import { makeNotificationStore } from "./notifications/NotificationStoreLive.ts";
import { makeProjectStore } from "./projects/ProjectStoreLive.ts";
import { makeHarnessStore } from "./providers/HarnessStoreLive.ts";
import { makeProviderStore } from "./providers/ProviderStoreLive.ts";
import { makeCheckoutStore } from "./repositories/CheckoutStoreLive.ts";
import { makeScriptJournal } from "./scripts/ScriptJournalLive.ts";
import { makeCalledSkillStore } from "./skills/CalledSkillStoreLive.ts";
import { makeSkillStore } from "./skills/SkillStoreLive.ts";
import { makeTerminalStore } from "./terminals/TerminalStoreLive.ts";
import { makeHappeningStore } from "./threads/HappeningStoreLive.ts";

/** `all` of each store, by the first of its tables. */
const STORES: Readonly<Record<string, Effect.Effect<unknown, unknown, SqlClient.SqlClient>>> = {
  answered_mcp_servers: Effect.flatMap(makeAnsweredServerStore(), ({ all }) => all),
  attachments: Effect.flatMap(makeAttachmentStore(), ({ all }) => all),
  branches: Effect.flatMap(makeBranchStore(), ({ all }) => all),
  called_skills: Effect.flatMap(makeCalledSkillStore(), ({ all }) => all),
  computers: Effect.flatMap(makeComputerStore(), ({ all }) => all),
  credentials: storedCredentials,
  engine_sessions: Effect.flatMap(makeSessionStore(), ({ all }) => all),
  harnesses: Effect.flatMap(makeHarnessStore(), ({ all }) => all),
  left_calls: Effect.flatMap(makeLeftCallStore(), ({ all }) => all),
  machines: Effect.flatMap(makeMachineStore(), ({ all }) => all),
  mcp_servers: Effect.flatMap(Effect.provide(makeMcpRegistry(), InstanceNamesLive), ({ all }) => all),
  project_folders: Effect.flatMap(makeFolderStore(), ({ all }) => all),
  projects: Effect.flatMap(makeProjectStore(), ({ all }) => all),
  providers: Effect.flatMap(makeProviderStore(), ({ all }) => all),
  scripts: Effect.flatMap(makeScriptJournal(), ({ all }) => all),
  seen_checkouts: Effect.flatMap(makeCheckoutStore(), ({ all }) => all),
  session_parts: Effect.flatMap(makeContextStore(), ({ all }) => all),
  skills: Effect.flatMap(makeSkillStore(), ({ all }) => all),
  stored_files: Effect.flatMap(makeStoredFileStore(), ({ all }) => all),
  subscriptions: Effect.flatMap(makeSubscriptionStore(), ({ all }) => all),
  uploads: Effect.flatMap(makeUploadStore(), ({ all }) => all),
  told: Effect.flatMap(makeNotificationStore(), ({ all }) => all),
  terminals: Effect.flatMap(makeTerminalStore(), ({ all }) => all),
  thread_begins: Effect.flatMap(makeToldFolderStore(), ({ all }) => all),
  thread_inbox: Effect.flatMap(makeThreadInbox(), ({ all }) => all),
  thread_mcp_servers: Effect.flatMap(makeThreadServerStore(), ({ all }) => all),
  thread_wakes: Effect.flatMap(makeHappeningStore(), ({ all }) => all),
  threads: Effect.flatMap(makeThreadStore(), ({ all }) => all),
  turns: Effect.flatMap(makeTurnStore(), ({ all }) => all),
  workspace_files: Effect.flatMap(makeWorkspaceFileStore(), ({ all }) => all),
  items: Effect.flatMap(makeItemStore(), ({ all }) => Stream.runDrain(all)),
};

interface CheckedTable {
  readonly table: string;
  /** What is wrong with the first row that this version of Loft cannot read, and where that is; none if it reads all. */
  readonly problem: string | null;
}

/** Reads every row that stores have, and says which tables this version of Loft cannot read. It changes nothing. */
export const checkRows: Effect.Effect<ReadonlyArray<CheckedTable>, never, SqlClient.SqlClient> = Effect.forEach(
  Object.entries(STORES),
  ([table, all]) =>
    Effect.matchCause(all, {
      onSuccess: () => ({ table, problem: null }),
      onFailure: (cause) => ({ table, problem: ErrorText.of(Cause.squash(cause)) }),
    }),
);
