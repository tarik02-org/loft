import { makeCommand } from "@loft/plugin/client/Command";

export const SHOW_LIST = makeCommand({
  plugin: "coding",
  name: "list",
  title: "Show or hide pull requests and issues",
  group: "Tabs",
  keys: ["Mod+Shift+G"],
});

export const SEND_COMMENT = makeCommand({
  plugin: "coding",
  name: "comment",
  title: "Send the comment",
  group: "Coding",
  keys: ["Mod+Enter"],
});

const ofItem = (name: string, title: string, words?: string) =>
  makeCommand({ plugin: "coding", name, title, group: "Coding", keys: [], ...(words === undefined ? {} : { words }) });
/** What is done with the pull request or the issue that is in sight. */
export const DO = {
  edit: ofItem("edit", "Edit the title and description", "rename pull request issue"),
  review: ofItem("review", "Review the pull request", "approve request changes comment"),
  rerun: ofItem("rerun", "Run failed checks again", "rerun retry ci"),
  ready: ofItem("ready", "Mark the pull request as ready for review", "draft undraft"),
  draft: ofItem("draft", "Convert the pull request to a draft"),
  close: ofItem("close", "Close the pull request or issue"),
  reopen: ofItem("reopen", "Reopen the pull request or issue"),
  mergeBase: ofItem("merge-base", "Merge the base branch into the pull request", "update branch"),
  rebase: ofItem("rebase", "Rebase the pull request onto its base branch", "update branch"),
  wait: ofItem("wait", "Merge the pull request when it is ready", "auto-merge automatically"),
  dontWait: ofItem("dont-wait", "Don't merge the pull request automatically", "auto-merge"),
  deleteBranch: ofItem("delete-branch", "Delete the branch of the pull request"),
  restoreBranch: ofItem("restore-branch", "Restore the branch of the pull request"),
  revert: ofItem("revert", "Open a pull request that reverts this one", "undo"),
} as const;
export type DoingId = keyof typeof DO;

export const SHOW_CHANGES = makeCommand({
  plugin: "coding",
  name: "changes",
  title: "Show or hide the changes",
  group: "Tabs",
  keys: ["Mod+D"],
  where: "elsewhere",
});
