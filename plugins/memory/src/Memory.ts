import * as Match from "effect/Match";
import * as Schema from "effect/Schema";

import { EnvironmentId } from "@loft/domain/Environment";
import type { ModelTask } from "@loft/domain/ModelTask";
import { PluginId } from "@loft/domain/Plugin";
import { Fragment, Reference } from "@loft/domain/Reference";
import { ThreadId } from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import { SkillName } from "@loft/domain/Skill";
import { ZoneId } from "@loft/domain/Zone";

/** The plugin that they belong to. */
export const MEMORY = PluginId.make("memory");
/** What tidies them. */
export const DREAM: ModelTask = { name: `${MEMORY}/dream`, title: "Memory", isThread: true };
/** The skill that has an agent tidy them. */
export const DREAM_SKILL = SkillName.make("memory-dream");
/** What an agent is asked to tidy all that applies where it works. */
export const DREAM_PROMPT = `[$${DREAM_SKILL}](loft:skill/${DREAM_SKILL}) Go over what is remembered for this place.`;

/** What was asked for is not there, or not any more. */
export class MemoryGone extends Schema.TaggedError<MemoryGone>()("MemoryGone", {
  what: Schema.Literals(["memory", "batch"]),
  id: Schema.String,
}) {
  override get message(): string {
    return `There is no ${this.what === "memory" ? "memory" : "change of memories"} ${this.id}`;
  }
}

export const MemoryId = Schema.String.pipe(Schema.brand("MemoryId"));
export type MemoryId = typeof MemoryId.Type;

/**
 * - `user`: who the person is and what they prefer.
 * - `feedback`: a correction, or a way of working that they confirmed.
 * - `project`: ongoing work, goals and constraints.
 * - `reference`: where to find something elsewhere.
 */
export const MemoryType = Schema.Literals(["user", "feedback", "project", "reference"]);
export type MemoryType = typeof MemoryType.Type;

/**
 * Where a memory applies. All but a global one belong to a zone, also those of a repository or an environment that several
 * zones have: what is remembered in one zone is never seen from another.
 */
export const MemoryScope = Schema.Union([
  Schema.TaggedStruct("Global", {}),
  Schema.TaggedStruct("Zone", { zoneId: ZoneId }),
  Schema.TaggedStruct("Project", { zoneId: ZoneId, projectId: ProjectId }),
  /** `repository` is as `repositoryOf` has it, the same for all addresses of it. */
  Schema.TaggedStruct("Repository", { zoneId: ZoneId, repository: Schema.NonEmptyString }),
  Schema.TaggedStruct("Environment", { zoneId: ZoneId, environmentId: EnvironmentId }),
]);
export type MemoryScope = typeof MemoryScope.Type;

/** The same for the same place. */
export const scopeKey: (scope: MemoryScope) => string = Match.valueTags({
  Global: () => "global",
  Zone: ({ zoneId }) => `zone ${zoneId}`,
  Project: ({ zoneId, projectId }) => `project ${zoneId} ${projectId}`,
  Repository: ({ zoneId, repository }) => `repository ${zoneId} ${repository}`,
  Environment: ({ zoneId, environmentId }) => `environment ${zoneId} ${environmentId}`,
});

/** What is known of a memory before it is read. */
export const MemoryLine = Schema.Struct({
  id: MemoryId,
  /** Counts its changes. Whoever changes it names the one they read. */
  version: Schema.Int,
  name: Schema.String,
  /** One line by which a later conversation decides whether to read it. */
  description: Schema.String,
  type: MemoryType,
  scope: MemoryScope,
  isPinned: Schema.Boolean,
  /** Who changed it last: an agent, whose thread may be gone, or the person. */
  isByAgent: Schema.Boolean,
  threadId: Schema.NullOr(ThreadId),
  createdAt: Schema.Finite,
  changedAt: Schema.Finite,
  /** By an agent. */
  lastReadAt: Schema.NullOr(Schema.Finite),
  readCount: Schema.Int,
});
export type MemoryLine = typeof MemoryLine.Type;

/** Why a memory is worth keeping. */
export const Origin = Schema.Struct({
  /** As it was given. */
  text: Schema.String,
  /** Where in a thread it is from, as far as that is known. */
  reference: Schema.NullOr(Reference),
  /**
   * It quotes the words of the reference. Otherwise the text is the agent's own, and the reference is to the message
   * that it was answering.
   */
  isQuoted: Schema.Boolean,
});
export type Origin = typeof Origin.Type;

/** The same with what somebody selected, if they did. Agents only quote, and the server looks where that stands. */
export const GivenOrigin = Schema.Struct({ text: Schema.String, from: Schema.optionalKey(Fragment) });
export type GivenOrigin = typeof GivenOrigin.Type;

/** One fact that agents keep between conversations. */
export const Memory = Schema.Struct({
  ...MemoryLine.fields,
  /** Markdown. */
  body: Schema.String,
  /** In the person's own words where there are some. A change adds to them, and a merged one has those of all. */
  origins: Schema.Array(Origin),
});
export type Memory = typeof Memory.Type;

const said = {
  name: Schema.String,
  description: Schema.String,
  type: MemoryType,
  body: Schema.String,
};
const read = { id: MemoryId, version: Schema.Int };

export const MemoryChange = Schema.Union([
  Schema.TaggedStruct("Create", { ...said, scope: MemoryScope, origin: Schema.optionalKey(GivenOrigin) }),
  /** What is left out stays. Another scope moves it. */
  Schema.TaggedStruct("Update", {
    ...read,
    name: Schema.optionalKey(Schema.String),
    description: Schema.optionalKey(Schema.String),
    type: Schema.optionalKey(MemoryType),
    body: Schema.optionalKey(Schema.String),
    scope: Schema.optionalKey(MemoryScope),
    /** One more. */
    origin: Schema.optionalKey(GivenOrigin),
    /** Those that are not so, by their places among the origins that it had. */
    dropped: Schema.optionalKey(Schema.Array(Schema.Int)),
  }),
  /** The first of them becomes this and stays where it is, unless `scope` says otherwise; the others go. */
  Schema.TaggedStruct("Merge", {
    memories: Schema.Array(Schema.Struct(read)),
    ...said,
    scope: Schema.optionalKey(MemoryScope),
  }),
  Schema.TaggedStruct("Delete", read),
]);
export type MemoryChange = typeof MemoryChange.Type;

/** Changes that are made together: all of them or none. */
export const ApplyMemories = Schema.Struct({
  /** What they do and why, for the history. */
  message: Schema.String,
  changes: Schema.Array(MemoryChange),
});
export type ApplyMemories = typeof ApplyMemories.Type;

/** What a memory was at one time. */
export const MemoryState = Schema.Struct({
  version: Schema.Int,
  ...said,
  scope: MemoryScope,
  origins: Schema.Array(Origin),
  isPinned: Schema.Boolean,
});
export type MemoryState = typeof MemoryState.Type;

/** What a batch did to one memory: made it if there is nothing before, and deleted it if there is nothing after. */
const stepOf = <State extends Schema.Constraint>(state: State) =>
  Schema.Union([
    Schema.Struct({ memoryId: MemoryId, before: Schema.Null, after: state, mergedInto: Schema.Null }),
    Schema.Struct({ memoryId: MemoryId, before: state, after: state, mergedInto: Schema.Null }),
    Schema.Struct({
      memoryId: MemoryId,
      before: state,
      after: Schema.Null,
      /** The memory that has what this one said, if it went because of that. */
      mergedInto: Schema.NullOr(MemoryId),
    }),
  ]);
export const MemoryStep = stepOf(MemoryState);
export type MemoryStep = typeof MemoryStep.Type;

export const MemoryBatchId = Schema.String.pipe(Schema.brand("MemoryBatchId"));
export type MemoryBatchId = typeof MemoryBatchId.Type;

const batch = {
  id: MemoryBatchId,
  message: Schema.String,
  isByAgent: Schema.Boolean,
  threadId: Schema.NullOr(ThreadId),
  createdAt: Schema.Finite,
  /** Whether it was taken back since. That is a batch too. */
  isUndone: Schema.Boolean,
};
/** Changes that were made together. */
export const MemoryBatch = Schema.Struct({ ...batch, steps: Schema.Array(MemoryStep) });
export type MemoryBatch = typeof MemoryBatch.Type;

const Shown = Schema.Struct({ name: Schema.String, scope: MemoryScope });
/** A batch in the history, without what memories say. */
export const MemoryBatchLine = Schema.Struct({ ...batch, steps: Schema.Array(stepOf(Shown)) });
export type MemoryBatchLine = typeof MemoryBatchLine.Type;

/** A message from which something was remembered. */
export const RememberedFrom = Schema.Struct({ memoryId: MemoryId, name: Schema.String, position: Schema.Int });
export type RememberedFrom = typeof RememberedFrom.Type;

export const LONGEST_NAME = 64;
export const LONGEST_DESCRIPTION = 150;
export const LONGEST_BODY = 8000;
export const LONGEST_ORIGIN = 1000;
export const LONGEST_MESSAGE = 200;
/** In one batch, and in one merge. */
export const MOST_CHANGES = 100;
export const MOST_MERGED = 20;
