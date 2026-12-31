import type { Stored } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { Begin } from "./Folders.ts";

/** Where commands of a thread's agent begin in an environment. */
export const ToldBegin = Schema.Struct({
  threadId: ThreadId,
  environmentId: EnvironmentId,
  /** None for the home folder. */
  path: Schema.NullOr(Schema.String),
  isOfProject: Schema.Boolean,
});
export type ToldBegin = typeof ToldBegin.Type;

/** A folder that the agent of a thread was asked about. */
export const Reminder = Schema.Struct({ threadId: ThreadId, environmentId: EnvironmentId, path: Schema.String });
export type Reminder = typeof Reminder.Type;

/** The tables `thread_begins` and `folder_reminders`: what the agent of a thread was told of folders. */
export class ToldFolderStore extends Context.Service<
  ToldFolderStore,
  {
    readonly all: Stored<{ readonly begins: ReadonlyArray<ToldBegin>; readonly reminders: ReadonlyArray<Reminder> }>;
    readonly begin: (id: ThreadId, environmentId: EnvironmentId) => Stored<ToldBegin | undefined>;
    /** Answers whether it was added: one that is there stays. */
    readonly addBegin: (id: ThreadId, environmentId: EnvironmentId, from: Begin | undefined) => Stored<boolean>;
    readonly putBegin: (id: ThreadId, environmentId: EnvironmentId, from: Begin | undefined) => Stored<void>;
    /** Those of a thread are these from now on, and no others. */
    readonly replaceBegins: (id: ThreadId, begins: ReadonlyMap<EnvironmentId, Begin | undefined>) => Stored<void>;
    /** Paths that a thread was asked about. */
    readonly reminders: (id: ThreadId, environmentId: EnvironmentId) => Stored<ReadonlyArray<string>>;
    /** Answers whether it was added: a thread is asked once. */
    readonly addReminder: (reminder: Reminder) => Stored<boolean>;
  }
>()("@loft/server/folders/ToldFolderStore") {}
