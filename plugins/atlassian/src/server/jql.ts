import { PROJECT_KEY } from "@loft/plugin-coding/contract/Forge";
import type { IssueSearch } from "@loft/plugin-coding/contract/Forge";
import { MYSELF, readBy } from "@loft/plugin-coding/contract/finding";
import type { HostSearch } from "@loft/plugin-coding/contract/finding";

const quoted = (text: string): string => `"${text.replaceAll(/["\\]/g, String.raw`\$&`)}"`;

/** Words as they are looked for: signs mean something to Jira, and the last one may not be written to its end. */
const wordsOf = (text: string): string => {
  const words = text.replaceAll(/[^\p{L}\p{N}_.@]+/gu, " ").trim();
  return /[\p{L}\p{N}]$/u.test(words) ? `${words}*` : words;
};

const KEY = new RegExp(String.raw`^(${PROJECT_KEY})-(\d+)$`);

const open = "statusCategory != Done ORDER BY updated DESC";
/** What somebody has to do with. That nobody has an issue is no answer to whose it is not. */
export const MINE = {
  assigned: `assignee = currentUser() AND ${open}`,
  own: `reporter = currentUser() AND (assignee is EMPTY OR assignee != currentUser()) AND ${open}`,
} as const;

/** Jira knows people by IDs that Loft does not show, so only the account itself is looked for. */
const BY = ["author", "assignee", "label", "status", "priority"] as const;
const mine = (values: ReadonlyArray<string>) => values.length === 1 && values[0] === MYSELF;

const among = (field: string, values: ReadonlyArray<string>) =>
  values.length === 0 ? [] : [`${field} in (${values.map(quoted).join(", ")})`];

/** What a person finds on all of a site, and what Jira can't look for. */
export function jqlFinding({ text, inTitle = false, state, repositories, by }: HostSearch) {
  const { of, unused } = readBy(by, BY);
  const people = (["author", "assignee"] as const).filter((one) => of(one).length > 0);
  const conditions = [
    ...among("project", repositories),
    ...people.filter((one) => mine(of(one))).map((one) => `${one === "author" ? "reporter" : one} = currentUser()`),
    ...among("labels", of("label")),
    ...among("status", of("status")),
    ...among("priority", of("priority")),
  ];
  return {
    // Jira refuses a search that nothing narrows down.
    jql:
      conditions.length === 0 && wordsOf(text) === ""
        ? undefined
        : conditionsOf(conditions, { ...(state === undefined ? {} : { state }), text, inTitle }),
    unused: [...unused, ...people.filter((one) => !mine(of(one)))],
  };
}

/** What a person or an agent wants to find, in Jira's query language. */
export const jqlOf = ({ isMine = false, project, ...wanted }: IssueSearch): string =>
  conditionsOf(
    [
      ...(project === undefined ? [] : [`project = ${quoted(project)}`]),
      ...(isMine ? ["assignee = currentUser()"] : []),
    ],
    wanted,
  );

function conditionsOf(
  first: ReadonlyArray<string>,
  { state, text = "", inTitle = false }: Pick<IssueSearch, "state" | "text"> & Pick<HostSearch, "inTitle">,
): string {
  const words = wordsOf(text);
  const key = text.trim().toUpperCase();
  const conditions = [
    ...first,
    ...(state === undefined ? [] : [`statusCategory ${state === "open" ? "!=" : "="} Done`]),
    // Jira refuses a search for the key of an issue that is not there, so the key alone is looked for.
    ...(KEY.test(key)
      ? [`key = ${quoted(key)}`]
      : words === ""
        ? []
        : [`${inTitle ? "summary" : "text"} ~ ${quoted(words)}`]),
  ];
  return `${conditions.join(" AND ")} ORDER BY updated DESC`;
}
