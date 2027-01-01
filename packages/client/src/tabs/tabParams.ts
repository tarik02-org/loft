import { FileAddress } from "@loft/domain/FilePlace";
import { TerminalId } from "@loft/domain/Terminal";
import { ThreadId } from "@loft/domain/Thread";
import { TabAddress } from "@loft/plugin/client/Tab";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

// What is kept of each tab, for those that are not known by their kind alone.

export const ThreadTab = Schema.Struct({ threadId: ThreadId });
/** Of a thread that is still to be started: nothing before anything is written in it. */
export const DraftTab = Schema.Struct({ draftId: Schema.optionalKey(Schema.String) });
/** What the agent of a thread has in its context. */
export const ContextTab = Schema.Struct({ threadId: ThreadId });
export const TurnDiffTab = Schema.Struct({
  threadId: ThreadId,
  first: Schema.Int,
  last: Schema.Int,
  startedAt: Schema.Finite,
  ordinal: Schema.Int,
});
export const TerminalTab = Schema.Struct({
  terminalId: TerminalId,
  title: Schema.String,
  /** A person's shell, which ends with its tab. An agent's command does not. */
  shell: Schema.Boolean,
});

export const decodeThreadTab = Schema.decodeUnknownSync(ThreadTab);
const decodeDraft = Schema.decodeUnknownOption(DraftTab);
/** One that was opened by a version before has nothing of the kind. */
export const decodeDraftTab = (params: unknown): typeof DraftTab.Type =>
  Option.getOrElse(decodeDraft(params), () => ({}));
export const decodeTurnDiff = Schema.decodeUnknownSync(TurnDiffTab);
export const decodeContextTab = Schema.decodeUnknownSync(ContextTab);
export const decodeTerminalTab = Schema.decodeUnknownSync(TerminalTab);
export const decodeFileTab = Schema.decodeUnknownSync(FileAddress);
export const decodePluginTab = Schema.decodeUnknownSync(TabAddress);
