import * as Jira from "@distilled.cloud/jira";
import type { Named } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { read, refused, same } from "./answers.ts";
import { User, knownOf, personOf } from "./fields.ts";
import { request } from "./request.ts";
import type { Site } from "./site.ts";

/** The most that are offered to choose from. */
const PEOPLE = 20;

/**
 * Within what the IDs of Cloud are of one person alone: an account is the same on all sites, and in all that Atlassian
 * has. It is written down with people, and so stays as it is.
 */
export const CLOUD_ACCOUNTS = "https://id.atlassian.com";

export const decodeUser = Schema.decodeUnknownEffect(User);
const decodeUsers = Schema.decodeUnknownEffect(Schema.Array(User));

/** Those that can be given an issue, or issues of a project. */
export const assignable = (
  site: Site,
  where: { readonly issueKey: string } | { readonly project: string },
  text: string,
) => {
  const wanted = site._tag === "Cloud" ? { query: text } : { username: text };
  return Jira.findAssignableUsers({ ...where, ...(text === "" ? {} : wanted), maxResults: PEOPLE }).pipe(
    read(decodeUsers),
  );
};

export const idOf = ({ accountId, name }: User): string => accountId ?? name ?? "";
/** As Jira wants to have somebody named. */
export const namedFor = (site: Site, id: string) => (site._tag === "Cloud" ? { accountId: id } : { name: id });

/** The one that somebody means by a name, an address, an ID, or `me`. */
export const personFor = Effect.fnUntraced(function* (
  site: Site,
  where: Parameters<typeof assignable>[1],
  to: string,
): Effect.fn.Return<User, ForgeProblem | Jira.JiraOpError | Jira.BadRequest | Jira.NotFound, Jira.JiraOpContext> {
  if (to === "me") {
    return yield* Jira.getCurrentUser({}).pipe(read(decodeUser));
  }
  const found = yield* assignable(site, where, to);
  const exact = found.filter(({ accountId, name, displayName, emailAddress }) =>
    [accountId, name, displayName, emailAddress].some((one) => same(one, to)),
  );
  // An ID of Cloud is no text that people are found by.
  const byId =
    found.length === 0 && site._tag === "Cloud" && !/[\s@]/.test(to)
      ? yield* Jira.findAssignableUsers({ ...where, accountId: to }).pipe(read(decodeUsers))
      : [];
  const fitting = [exact, found, byId].find((some) => some.length > 0) ?? [];
  const [person, ...others] = fitting;
  return person === undefined
    ? yield* refused(`Nobody called "${to}" can be assigned issues there`)
    : others.length > 0
      ? yield* refused(
          `Several are called "${to}": ${fitting.map((one) => `${personOf(one).login} (${idOf(one)})`).join(", ")}. Say one of the IDs.`,
        )
      : person;
});

const namedOf = (user: User): ReadonlyArray<Named> => {
  const known = knownOf(user);
  return known === undefined ? [] : [{ ...known, handle: user.name, name: user.displayName }];
};

const decodeFound = Schema.decodeUnknownEffect(Schema.Struct({ values: Schema.Array(User) }));

/** Who has the ID. On Cloud a list is asked for, as reading a single one takes the right to browse all people. */
export const personWith = Effect.fnUntraced(function* (site: Site, id: string) {
  const users =
    site._tag === "Cloud"
      ? yield* request("GET", UrlPath.make`/user/bulk?accountId=${id}`).pipe(
          Effect.flatMap((response) => response.json),
          read(decodeFound),
          Effect.map(({ values }) => values),
        )
      : [yield* Jira.getUser({ key: id }).pipe(read(decodeUser))];
  const [named] = users.flatMap(namedOf);
  return (
    named ??
    (yield* new ForgeProblem({
      reason: { _tag: "Missing" },
      detail: "Jira has nobody with this ID, or does not say who",
    }))
  );
});

/** Those on a site whose name or address begins so. Jira finds nobody for who has no right to browse people there. */
export const peopleCalled = (site: Site, words: string) =>
  Jira.findUsers({ ...(site._tag === "Cloud" ? { query: words } : { username: words }), maxResults: PEOPLE }).pipe(
    read(decodeUsers),
    Effect.map((users) => users.flatMap(namedOf)),
  );
