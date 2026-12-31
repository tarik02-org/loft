import { whoKey } from "@loft/domain/Who";
import type { Known } from "@loft/domain/Who";
import type { Suggested, SuggestedGroup } from "@loft/plugin/web/Suggested";
import * as SearchWords from "@loft/utils/SearchWords";

import { PERSON } from "../Contact.ts";
import type { ContactLine, Found, Handle } from "../Contact.ts";
import type { SearchPlace } from "../ContactRpcs.ts";
import { markOf } from "./marks.tsx";

/** Before anybody types there is to be room for all else that `@` offers. */
const MOST_FIRST = 5;
const MOST = 8;
/** Of those whom nobody here knows. */
const MOST_ELSEWHERE = 3;
/** The services are asked from this many letters on. */
export const LEAST_LETTERS = 2;

const namesOf = ({ handle, name }: Known): ReadonlyArray<string> => [handle ?? "", name ?? ""];
/** What tells people of one name apart. */
const hintOf = (handles: ReadonlyArray<Pick<Handle, "who" | "serviceName">>, called: string): string =>
  [...new Set(handles.map(({ who: { handle, name }, serviceName }) => handle ?? name ?? serviceName))]
    .filter((text) => text !== called)
    .join(", ");

/** Whom contacts offer for what is typed: who is called just so first, and otherwise those that matter most. */
export function suggestedPeople(
  lines: ReadonlyArray<ContactLine>,
  query: string,
  calledOf: (line: ContactLine) => string,
): ReadonlyArray<Suggested> {
  const isTyped = query.trim() !== "";
  const allOf = (line: ContactLine) => [calledOf(line), ...line.handles.flatMap(({ who }) => namesOf(who))];
  const rankOf = (line: ContactLine) => Math.min(...allOf(line).map((name) => SearchWords.rankOf(name, query)));
  return lines
    .filter((line) => (isTyped ? SearchWords.areBegunIn(allOf(line), query) : !line.isMe && !line.isOnlySeen))
    .map((line) => ({ line, rank: rankOf(line) }))
    .toSorted((one, other) => one.rank - other.rank)
    .map(({ line }) => line)
    .slice(0, isTyped ? MOST : MOST_FIRST)
    .map((line) => {
      const label = calledOf(line);
      const hint = hintOf(line.handles, label);
      const row = { kind: PERSON, id: line.id, label, isBot: line.isBot, Mark: markOf(label, line.isBot) };
      return hint === "" ? row : Object.assign(row, { hint });
    });
}

interface Answer {
  readonly place: SearchPlace;
  readonly found: ReadonlyArray<Found>;
  readonly isAsked: boolean;
  readonly problem?: string | undefined;
}

/**
 * With what services have found of those who are offered: a handle that this zone did not know. It comes in once they are
 * chosen, so that the agent has it.
 */
export function withFound(
  people: ReadonlyArray<Suggested>,
  lines: ReadonlyArray<ContactLine>,
  answers: ReadonlyArray<Answer>,
  onChoose: (who: Known) => void,
): ReadonlyArray<Suggested> {
  const found = Map.groupBy(
    answers.flatMap((answer) => answer.found),
    ({ id }) => String(id),
  );
  return people.map((row) => {
    const here = new Set(lines.find(({ id }) => id === row.id)?.handles.map(({ who }) => whoKey(who)));
    const others = (found.get(row.id) ?? []).filter(({ who }) => !here.has(whoKey(who)));
    const hint = [row.hint ?? "", hintOf(others, row.label)].filter((text) => text !== "").join(", ");
    return others.length === 0
      ? row
      : Object.assign({}, row, hint === "" ? {} : { hint }, {
          onChoose: () => {
            for (const { who } of others) {
              onChoose(who);
            }
          },
        });
  });
}

/**
 * The few whom services have found, but for those who are offered already. Some of them may be in contacts all the same.
 * Services also find people by what they do not show, such as an e-mail: of strangers those are left out, as nobody could
 * tell why they are there.
 */
export function suggestedElsewhere(
  query: string,
  answers: ReadonlyArray<Answer>,
  offered: ReadonlySet<string>,
  known: ReadonlySet<string>,
  onChoose: (who: Known) => void,
): SuggestedGroup {
  const words = SearchWords.of(query.replaceAll("@", " "));
  const rankOf = ({ who }: Found) => Math.min(...namesOf(who).map((name) => SearchWords.rankOf(name, query)));
  const found = new Map(
    answers.flatMap((answer) => answer.found.map((one) => [one.id, { one, place: answer.place }] as const)),
  );
  return {
    title: "In the services",
    rowsLater: MOST_ELSEWHERE,
    rows: [...found.values()]
      .filter(
        ({ one }) =>
          !offered.has(one.id) && (known.has(one.id) || SearchWords.areIn(namesOf(one.who).join(" "), words)),
      )
      .toSorted(({ one }, { one: other }) => rankOf(one) - rankOf(other))
      .slice(0, MOST_ELSEWHERE)
      .map(({ one: { id, who, serviceName }, place }) => {
        const label = who.name ?? who.handle ?? who.id;
        const row = {
          kind: PERSON,
          id,
          label,
          hint: [who.handle === label ? undefined : who.handle, `${serviceName}, ${place.name}`]
            .filter((text) => text !== undefined)
            .join(", "),
          isBot: who.isBot === true,
          Mark: markOf(label, who.isBot === true),
          onChoose: () => {
            onChoose(who);
          },
        };
        return known.has(id) ? row : Object.assign(row, { tag: "New" });
      }),
    notes: answers.flatMap(({ place: { service, serviceName, key, name }, isAsked, problem }) =>
      isAsked || problem !== undefined
        ? [
            {
              id: `${service} ${key}`,
              name: `${serviceName}, ${name}`,
              ...(problem === undefined ? {} : { problem }),
            },
          ]
        : [],
    ),
  };
}
