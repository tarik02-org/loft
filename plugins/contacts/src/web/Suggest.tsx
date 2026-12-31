import type { Known } from "@loft/domain/Who";
import type { SuggestProps } from "@loft/plugin/web/Suggested";
import { useSettledDown } from "@loft/ui/useSettledDown";

import { useBring, useCalled, useOffered, useSearch } from "../client/contacts.ts";
import { LEAST_LETTERS, suggestedElsewhere, suggestedPeople, withFound } from "./suggesting.ts";

/** GitHub takes no more than 30 searches in a minute. */
const PAUSE_MILLISECONDS = 250;

/** What `@` offers of people: contacts at once, and then whomever the services find. */
export function Suggest({ query, zoneId, children }: SuggestProps) {
  const lines = useOffered(zoneId);
  const called = useCalled(lines);
  const typed = query.trim();
  const settled = useSettledDown(typed, PAUSE_MILLISECONDS);
  const isEnough = typed.length >= LEAST_LETTERS;
  const { canAsk, answers } = useSearch(zoneId, isEnough && settled === typed ? typed : "");
  const bring = useBring();
  const isComplete = settled === typed && answers.length > 0 && !answers.some(({ isAsked }) => isAsked);
  const people = suggestedPeople(lines, query, called);
  const onChoose = (who: Known) => {
    bring.mutate({ who, zoneId }, { failed: "Couldn't add them to contacts" });
  };
  return children([
    { title: "People", rows: withFound(people, lines, answers, onChoose), notes: [] },
    ...(canAsk && isEnough
      ? [
          {
            ...suggestedElsewhere(
              typed,
              answers,
              new Set(people.map(({ id }) => id)),
              new Set(lines.map(({ id }) => id)),
              onChoose,
            ),
            isComplete,
          },
        ]
      : []),
  ]);
}
