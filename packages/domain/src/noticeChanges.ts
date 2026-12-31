import { MANY } from "./Notification.ts";
import type { ShellNotification } from "./Shell.ts";

/** What of these is other than what a system shows: `before` has the IDs of that by their tags. */
export function noticeChanges(before: ReadonlyMap<string, string>, all: ReadonlyArray<ShellNotification>) {
  const ids = new Map(all.map(({ tag, id }) => [tag, id]));
  return {
    ids,
    /** The tags of those that are not there any more. */
    gone: [...before.keys()].filter((tag) => !ids.has(tag)),
    fresh: all
      .filter(({ tag, id }) => before.get(tag) !== id)
      // That of many makes a sound only once.
      .map((one) => ({ one, isSilent: one.tag === MANY && before.has(MANY) })),
  };
}
