import { useIsOff } from "@loft/plugin/kit/TurnedOff";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import type { SuggestProps, Suggested } from "@loft/plugin/web/Suggested";
import { useSettledDown } from "@loft/ui/useSettledDown";
import * as Listed from "@loft/utils/Listed";

import { SEARCH_PAUSE_MILLISECONDS, SETTINGS } from "../client/coding.ts";
import type { OfferedItem } from "../client/numbers.ts";
import { useNumbers } from "../client/useNumbers.ts";
import { mentionOf } from "../mention.ts";
import { lookOf, stateMark } from "./presentation.tsx";

/** What `#` offers: pull requests and issues, by their number or words of their title. */
export function SuggestNumbers({ zoneId, children, ...asked }: SuggestProps) {
  const isUsable = useIsUsableHere(zoneId);
  const isOff = useIsOff();
  const typed = `${asked.before ?? ""}#${asked.query}`;
  const { linked, others, later, placeOf } = useNumbers({
    ...asked,
    isUsable: ({ id, credential }) => isUsable(credential) && !isOff(SETTINGS, id),
    isSettled: useSettledDown(typed, SEARCH_PAUSE_MILLISECONDS) === typed,
  });
  const rowOf = ({ ref, name, title, state, status }: OfferedItem): Suggested => {
    const place = placeOf(ref);
    return {
      ...mentionOf(ref),
      label: `${name} ${title}`,
      Mark: stateMark(ref, lookOf(ref, state, status)),
      ...(place === undefined ? {} : { hint: place }),
    };
  };
  return children([
    { title: "Linked to this thread", rows: linked.map(rowOf), notes: [] },
    { title: "Pull requests and issues", rows: others.map(rowOf), notes: [] },
    ...(later.rowsLater === 0
      ? []
      : [
          {
            title: later.hosts.length === 0 ? "Pull requests and issues" : `From ${Listed.and(later.hosts)}`,
            rows: later.items.map(rowOf),
            rowsLater: later.rowsLater,
            isComplete: later.isComplete,
            notes: later.notes,
          },
        ]),
  ]);
}
