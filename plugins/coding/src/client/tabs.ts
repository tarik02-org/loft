import { tabOf } from "@loft/plugin/client/Tab";
import { ProjectId } from "@loft/domain/Project";
import * as Schema from "effect/Schema";

import { CommitRef, FileRef, ItemRef, RepositoryRef } from "../contract/Forge.ts";
import { CHANGES, COMMIT, mentionOf, mentionOfCommit } from "../mention.ts";

const plugin = "coding";

/** A pull request or an issue. */
export const ITEM = tabOf({ plugin, name: "item", params: ItemRef, mention: mentionOf, isLookedAt: true });
/** What a pull request changes, by itself: a phone has no room for it beside the rest. */
export const CODE = tabOf({ plugin, name: "code", params: ItemRef, mention: mentionOf, countsAs: "item" });
export const COMMIT_TAB = tabOf({
  plugin,
  name: COMMIT,
  params: CommitRef,
  mention: mentionOfCommit,
  isLookedAt: true,
  countsAs: "item",
});
/** A file as it is with a commit, only to be read. It never takes the place of the changes that it was opened from. */
export const FILE_TAB = tabOf({
  plugin,
  name: "file",
  params: Schema.Struct({ ...FileRef.fields, wasDeleted: Schema.optionalKey(Schema.Boolean) }),
  countsAs: "item",
});
/** A picture that a text there has, by itself. */
export const PICTURE_TAB = tabOf({
  plugin,
  name: "picture",
  params: Schema.Struct({ ...RepositoryRef.fields, address: Schema.String, name: Schema.String }),
});
/** Those of all accounts. */
export const MINE = tabOf({ plugin, name: "mine", params: Schema.Struct({}) });
/** The same of issues. */
export const MY_ISSUES = tabOf({ plugin, name: "issues", params: Schema.Struct({}) });
export const LIST = tabOf({ plugin, name: "list", params: Schema.Struct({}) });
/** What has changed where a project works: that which has the tab, or another one that somebody spoke of. */
export const CHANGES_TAB = tabOf({
  plugin,
  name: CHANGES,
  params: Schema.Struct({ of: Schema.optionalKey(ProjectId) }),
  mention: ({ of }, projectId) => ({ kind: CHANGES, id: of ?? projectId }),
  area: "main",
  isMaximized: true,
});
