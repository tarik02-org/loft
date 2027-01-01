import * as Jira from "@distilled.cloud/jira";
import type {
  Found,
  ForgeAdapter,
  Host,
  IssueChange,
  ItemAt,
  NewIssue,
  RepositoryAt,
} from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem, Project } from "@loft/plugin-coding/contract/Forge";
import type { Comment, Status } from "@loft/plugin-coding/contract/Forge";
import type { HostSearch } from "@loft/plugin-coding/contract/finding";
import { LISTED, MOST, allOf, asSeen, inOrder, saidOf, tooMany, upTo } from "@loft/plugin-coding/contract/adapting";
import { problemOfAnswer } from "@loft/plugin-coding/contract/problem";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Headers from "effect/http/Headers";

import { adfToMarkdown } from "./adfToMarkdown.ts";
import { read, refused, same } from "./answers.ts";
import * as Attachments from "./attachments.ts";
import {
  CommentAnswer,
  FieldNames,
  IssueAnswer,
  IssueTypes,
  ListedNames,
  personOf,
  statusOf,
  timeOf,
} from "./fields.ts";
import type { Related } from "./fields.ts";
import { changedAdf } from "./changedAdf.ts";
import * as Confluence from "./confluence.ts";
import { CONFLUENCE, FORGE, JIRA } from "./forge.ts";
import { MINE, jqlFinding, jqlOf } from "./jql.ts";
import { markdownToAdf } from "./markdownToAdf.ts";
import { markdownToWiki } from "./markdownToWiki.ts";
import { mentionOf } from "./mentioned.ts";
import {
  CLOUD_ACCOUNTS,
  assignable,
  decodeUser,
  idOf,
  namedFor,
  peopleCalled,
  personFor,
  personWith,
} from "./people.ts";
import { request } from "./request.ts";
import type { Atlassian } from "./service.ts";
import { makeSites } from "./site.ts";
import type { Site } from "./site.ts";
import { wikiToMarkdown } from "./wikiToMarkdown.ts";

const decodeIssue = Schema.decodeUnknownEffect(IssueAnswer);
const decodeIssues = Schema.decodeUnknownEffect(Schema.Array(IssueAnswer));
const FoundIssues = Schema.Array(Schema.Struct({ ...IssueAnswer.fields, id: Schema.String }));
const decodeFound = Schema.decodeUnknownEffect(FoundIssues);
const decodeFoundThere = Schema.decodeUnknownEffect(Schema.Struct({ total: Schema.Int, issues: FoundIssues }));
const decodeComment = Schema.decodeUnknownEffect(CommentAnswer);
const decodeComments = Schema.decodeUnknownEffect(Schema.Array(CommentAnswer));
const decodeTypes = Schema.decodeUnknownEffect(IssueTypes);
const decodeProjects = Schema.decodeUnknownEffect(Schema.Array(Project));

const keyOf = ({ repository, number }: Pick<ItemAt, "repository" | "number">) => `${repository}-${number}`;
const partsOf = (key: string) => {
  const at = key.lastIndexOf("-");
  return { repository: key.slice(0, at), number: Number(key.slice(at + 1)) };
};
const pageOf = (address: string, key: string) => UrlPath.make`${UrlPath.raw(address)}/browse/${key}`;

/** Cloud has documents, and a Data Center has texts with its own markup. */
const textOf = (body: Schema.Json | undefined): string =>
  body === null || body === undefined ? "" : typeof body === "string" ? wikiToMarkdown(body) : adfToMarkdown(body);
const writtenFor = (site: Site, markdown: string) =>
  site._tag === "Cloud" ? markdownToAdf(markdown) : markdownToWiki(markdown);

/** The same in the place of another text: what reads as before stays as it was. */
const changedText = (site: Site, before: Schema.Json | undefined, markdown: string) =>
  site._tag === "Cloud" ? changedAdf(before ?? null, markdown) : writtenFor(site, markdown);

const stateOf = ({ stage }: Status) => (stage === "done" ? ("closed" as const) : ("open" as const));

const itemOf = (address: string, { key, fields }: IssueAnswer) => {
  const status = statusOf(fields.status);
  return {
    ...partsOf(key),
    url: pageOf(address, key),
    title: fields.summary ?? "",
    author: fields.reporter === null || fields.reporter === undefined ? null : personOf(fields.reporter),
    labels: (fields.labels ?? []).map((name) => ({ name, color: null })),
    createdAt: timeOf(fields.created),
    updatedAt: timeOf(fields.updated),
    state: stateOf(status),
    status,
    ...(fields.issuetype === null || fields.issuetype === undefined ? {} : { type: fields.issuetype.name }),
    ...(fields.priority === null || fields.priority === undefined ? {} : { priority: fields.priority.name }),
    assignees: fields.assignee === null || fields.assignee === undefined ? [] : [personOf(fields.assignee)],
  };
};

const relatedOf = (address: string, { key, fields: { summary, status } }: Related) => {
  const now = status === null || status === undefined ? undefined : statusOf(status);
  return {
    ...partsOf(key),
    url: pageOf(address, key),
    title: summary ?? "",
    state: now === undefined ? ("open" as const) : stateOf(now),
    ...(now === undefined ? {} : { status: now }),
  };
};
const commentOf = (page: string, { id, author, body, created }: CommentAnswer): Comment => ({
  id,
  author: author === null || author === undefined ? null : personOf(author),
  body: textOf(body),
  at: timeOf(created),
  url: UrlPath.make`${UrlPath.raw(page)}?focusedCommentId=${id}`,
});

const readIssue = Effect.fn("Jira.issue")(function* (at: ItemAt) {
  const issueIdOrKey = keyOf(at);
  const [issue, comments] = yield* Effect.all(
    [
      Jira.getIssue({ issueIdOrKey, fields: FieldNames, expand: "transitions" }).pipe(read(decodeIssue)),
      // The last ones, if there are more: those are what is new.
      upTo(Jira.getComments.items({ issueIdOrKey, orderBy: "-created", maxResults: 100 })).pipe(read(decodeComments)),
    ],
    { concurrency: 2 },
  );
  const item = itemOf(at.address, issue);
  const { description, parent, subtasks, issuelinks } = issue.fields;
  return {
    ...item,
    body: textOf(description),
    entries: inOrder(saidOf(comments.map((comment) => commentOf(item.url, comment)))),
    moves: (issue.transitions ?? []).map(({ id, name, to }) => ({ id, name, to: statusOf(to) })),
    ...(parent === null || parent === undefined ? {} : { parent: relatedOf(at.address, parent) }),
    relations: [
      ...(subtasks ?? []).map((other) => ({ how: "is the parent of", issue: relatedOf(at.address, other) })),
      ...(issuelinks ?? []).flatMap(({ type, inwardIssue, outwardIssue }) => {
        // It has only the other one of the two.
        const other = inwardIssue ?? outwardIssue ?? undefined;
        const how = inwardIssue === null || inwardIssue === undefined ? type.outward : type.inward;
        return other === undefined ? [] : [{ how, issue: relatedOf(at.address, other) }];
      }),
    ],
  };
});

const searched = Effect.fnUntraced(function* (address: string, jql: string) {
  const { issues } = yield* Jira.searchAndReconsileIssuesUsingJql({ jql, fields: ListedNames, maxResults: LISTED });
  return (yield* read(decodeIssues)(Effect.succeed(issues))).map((issue) => itemOf(address, issue));
});

/** The open ones that are assigned to the account, and the others that it reported. */
const readMine = Effect.fn("Jira.readMine")(function* (address: string) {
  const all = yield* Effect.all(
    [
      Effect.map(searched(address, MINE.assigned), (found) =>
        found.map((issue) => Object.assign(issue, { why: "assigned" as const })),
      ),
      Effect.map(searched(address, MINE.own), (found) =>
        found.map((issue) => Object.assign(issue, { why: "own" as const })),
      ),
    ],
    { concurrency: 2 },
  );
  return { items: all.flat(), isPartial: false };
});

/** Cloud no longer counts what a search finds. */
const foundIn = Effect.fn("Jira.find")(function* (address: string, wanted: HostSearch) {
  if (wanted.kind === "pull") {
    return yield* refused("Jira has no pull requests");
  }
  const { jql, unused } = jqlFinding(wanted);
  if (jql === undefined) {
    return yield* refused("Jira can't search by any of this. Write a word to look for.");
  }
  const items = yield* searched(address, jql);
  return { total: items.length < LISTED ? items.length : null, isPartial: false, unused, items };
});

/** All that a search finds, by the IDs that stay when an issue gets another key. */
const searchedAll = Effect.fn("Jira.searchedAll")(function* (site: Site, address: string, query: string) {
  const jql = /\border\s+by\b/i.test(query) ? query : `${query} ORDER BY created ASC`;
  const wanted = { jql, fields: ListedNames };
  const found =
    site._tag === "Cloud"
      ? yield* allOf(Jira.searchAndReconsileIssuesUsingJql.items({ ...wanted, maxResults: 100 })).pipe(
          read(decodeFound),
        )
      : yield* Jira.searchAndReconsileIssuesUsingJql({ ...wanted, maxResults: MOST }).pipe(
          read(decodeFoundThere),
          // It has other pages than Cloud, and says how many there are.
          Effect.filterOrFail(({ total, issues }) => total <= issues.length, tooMany),
          Effect.map(({ issues }) => issues),
        );
  return found.map(({ id, ...issue }): Found => {
    const { repository, number, url, title, author, labels } = itemOf(address, issue);
    return { id, kind: "issue", repository, number, url, title, author, labels };
  });
});

const createIssue = Effect.fnUntraced(function* (
  site: Site,
  { address, repository: project }: RepositoryAt,
  { title, body, type, parent, labels, priority, assignees }: NewIssue,
) {
  const [assignee, ...others] = assignees;
  if (others.length > 0) {
    return yield* refused("Jira gives an issue to one person");
  }
  const { issueTypes, values } = yield* Jira.getCreateIssueMetaIssueTypes({ projectIdOrKey: project }).pipe(
    read(decodeTypes),
  );
  const types = issueTypes ?? values ?? [];
  const usual = types.filter(({ subtask }) => (subtask === true) === (parent !== undefined));
  const chosen =
    type === undefined
      ? // What is a part of an epic is none of its subtasks.
        (usual.find(({ name }) => same(name, "Task")) ?? usual[0] ?? types[0])
      : types.find(({ name }) => same(name, type));
  if (chosen === undefined) {
    return yield* refused(
      types.length === 0
        ? `No issue can be created in ${project}`
        : `${project} has no issues of the type "${type}", but ${types.map(({ name }) => name).join(", ")}`,
    );
  }
  const person = assignee === undefined ? undefined : yield* personFor(site, { project }, assignee);
  const { key = "" } = yield* Jira.createIssue({
    fields: {
      project: { key: project },
      issuetype: { id: chosen.id },
      summary: title,
      ...(body.trim() === "" ? {} : { description: writtenFor(site, body) }),
      ...(labels.length === 0 ? {} : { labels }),
      ...(priority === undefined ? {} : { priority: { name: priority } }),
      ...(parent === undefined ? {} : { parent: { key: parent } }),
      ...(person === undefined ? {} : { assignee: namedFor(site, idOf(person)) }),
    },
  });
  return {
    number: partsOf(key).number,
    url: pageOf(address, key),
    labels: labels.map((name) => ({ name, color: null })),
    assignees: person === undefined ? [] : [personOf(person)],
  };
});

const moveIssue = Effect.fnUntraced(function* (at: ItemAt, to: string) {
  const issueIdOrKey = keyOf(at);
  const { fields, transitions } = yield* Jira.getIssue({
    issueIdOrKey,
    fields: FieldNames,
    expand: "transitions",
  }).pipe(read(decodeIssue));
  const ways = transitions ?? [];
  const named = ways.filter(({ id, name }) => id === to || same(name, to));
  const leading = ways.filter((way) => same(way.to.name, to));
  const [way, ...others] = named.length > 0 ? named : leading;
  if (way === undefined) {
    return same(fields.status.name, to)
      ? statusOf(fields.status)
      : yield* refused(
          `${issueIdOrKey} is "${fields.status.name}", and cannot go to "${to}" from there${ways.length === 0 ? "" : `, only to: ${ways.map((one) => `"${one.to.name}"`).join(", ")}`}`,
        );
  }
  if (others.length > 0) {
    return yield* refused(
      `Several ways lead to "${to}": ${[way, ...others].map(({ id, name }) => `"${name}" (${id})`).join(", ")}. Say the ID of one.`,
    );
  }
  yield* Jira.doTransition({ issueIdOrKey, transition: { id: way.id } });
  return statusOf(way.to);
});

const updateIssue = Effect.fnUntraced(function* (site: Site, at: ItemAt, { was, title, body, labels }: IssueChange) {
  const issueIdOrKey = keyOf(at);
  const now =
    was === undefined && body === undefined
      ? undefined
      : (yield* Jira.getIssue({ issueIdOrKey, fields: FieldNames }).pipe(read(decodeIssue))).fields;
  yield* asSeen(was, { title: now?.summary ?? "", body: textOf(now?.description) });
  const written = (text: string) => (text.trim() === "" ? null : changedText(site, now?.description, text));
  yield* Jira.editIssue({
    issueIdOrKey,
    fields: {
      ...(title === undefined ? {} : { summary: title }),
      ...(body === undefined ? {} : { description: written(body) }),
    },
    ...(labels === undefined
      ? {}
      : {
          update: { labels: [...labels.add.map((add) => ({ add })), ...labels.remove.map((remove) => ({ remove }))] },
        }),
  });
  return itemOf(at.address, yield* Jira.getIssue({ issueIdOrKey, fields: ListedNames }).pipe(read(decodeIssue)));
});

export const makeAdapter = Effect.fn("makeJiraAdapter")(function* (atlassian: Atlassian) {
  const { asking, askingConfluence, look, openedBy, siteOf } = yield* makeSites(atlassian);

  const meIn = (host: Host) =>
    asking(host, () => Jira.getCurrentUser({}).pipe(read(decodeUser))).pipe(
      // Accounts are told apart by it, and several people may have the same name.
      Effect.map((user) => ({ ...personOf(user), login: user.emailAddress ?? user.name ?? personOf(user).login })),
    );
  /** A site may have one of the two alone, and says so by having nothing where the other one would be. */
  const opensOn = Effect.fn("Atlassian.opens")(function* (
    host: Host,
  ): Effect.fn.Return<ReadonlyArray<string>, ForgeProblem> {
    if ((yield* siteOf(host.address))._tag === "DataCenter") {
      return [JIRA];
    }
    if (host.username === null) {
      return (yield* openedBy(host.token)).find(({ address }) => address === host.address)?.opens ?? [];
    }
    const [jira, confluence] = yield* Effect.all(
      [look(host, "/rest/api/3/myself"), look(host, "/wiki/rest/api/user/current")],
      { concurrency: 2 },
    );
    if (jira !== "there" && confluence !== "there" && (jira === "refused" || confluence === "refused")) {
      return yield* problemOfAnswer("Atlassian", { status: 401, headers: Headers.empty });
    }
    const opens = [...(jira === "there" ? [JIRA] : []), ...(confluence === "there" ? [CONFLUENCE] : [])];
    return opens.length > 0
      ? opens
      : yield* new ForgeProblem({
          reason: { _tag: "Missing" },
          detail: `${new URL(host.address).host} has neither Jira nor Confluence, or this account may use none of them`,
        });
  });

  return {
    forge: FORGE,
    people: {
      // What Atlassian asks of who keeps more than an ID: `docs/internals/services.md`.
      areNamesKept: false,
      placeOf: (address) => Effect.map(siteOf(address), (site) => (site._tag === "Cloud" ? CLOUD_ACCOUNTS : address)),
      lookUp: (host, id) => asking(host, (site) => personWith(site, id)),
      search: (host, words) => asking(host, (site) => peopleCalled(site, words)),
      write: mentionOf,
    },
    sites: { signInAt: atlassian.auth, openedBy },
    opens: opensOn,
    me: (host) => {
      const tryConfluence = (_: ForgeProblem["reason"], problem: ForgeProblem) =>
        Effect.flatMap(
          Effect.orElseSucceed(opensOn(host), (): ReadonlyArray<string> => []),
          (opens) =>
            opens.includes(CONFLUENCE) && !opens.includes(JIRA)
              ? askingConfluence(host, Confluence.me)
              : Effect.fail(problem),
        );
      return Effect.catchReasons(meIn(host), "ForgeProblem", {
        SignIn: tryConfluence,
        Forbidden: tryConfluence,
        Missing: tryConfluence,
        Refused: tryConfluence,
        Early: tryConfluence,
        Changed: tryConfluence,
        Unavailable: tryConfluence,
      });
    },
    access: (at) =>
      asking(at, () =>
        Effect.gen(function* () {
          yield* Jira.getProject({ projectIdOrKey: at.repository });
          const { permissions = {} } = yield* Jira.getMyPermissions({
            projectKey: at.repository,
            permissions: "ADD_COMMENTS",
          });
          return permissions["ADD_COMMENTS"]?.havePermission === true ? ("write" as const) : ("read" as const);
        }),
      ),
    picture: (at, wanted) => asking(at, () => Attachments.read(at.address, wanted)),
    uploads: {
      areOfItem: true,
      terms: (at) => asking(at, () => Attachments.terms),
      put: ({ number, ...at }, picture) =>
        number === undefined
          ? Effect.die("It is told of an issue")
          : asking(at, (site) =>
              Attachments.attach(site, { address: at.address, key: keyOf({ ...at, number }) }, picture),
            ),
    },
    say: (at, { body }) =>
      asking(at, (site) =>
        Jira.addComment({ issueIdOrKey: keyOf(at), body: writtenFor(site, body) }).pipe(
          read(decodeComment),
          Effect.map((comment) => commentOf(pageOf(at.address, keyOf(at)), comment)),
        ),
      ),
    comments: {
      edit: (at, { body, was }) =>
        asking(at, (site) =>
          Effect.gen(function* () {
            const of = { issueIdOrKey: keyOf(at), id: at.comment };
            const now = yield* Jira.getComment(of).pipe(read(decodeComment));
            yield* asSeen({ body: was }, { title: "", body: textOf(now.body) });
            yield* Jira.updateComment({ ...of, body: changedText(site, now.body, body) });
          }),
        ),
      remove: (at) => asking(at, () => Effect.asVoid(Jira.deleteComment({ issueIdOrKey: keyOf(at), id: at.comment }))),
    },
    issues: {
      update: (at, change) => asking(at, (site) => updateIssue(site, at, change)),
      list: (at, wanted) => asking(at, () => searched(at.address, jqlOf({ ...wanted, project: at.repository }))),
      mine: (host) => asking(host, () => readMine(host.address)),
      create: (at, issue) => asking(at, (site) => createIssue(site, at, issue)),
      read: (at) => asking(at, () => readIssue(at)),
    },
    searches: {
      all: (host, query) => asking(host, (site) => searchedAll(site, host.address, query)),
      find: (host, wanted) => asking(host, () => foundIn(host.address, wanted)),
    },
    tracker: {
      projects: (host) =>
        asking(host, (site) =>
          Effect.gen(function* () {
            return site._tag === "Cloud"
              ? yield* upTo(Jira.searchProjects.items({ orderBy: "-lastIssueUpdatedTime", maxResults: 50 })).pipe(
                  read(decodeProjects),
                )
              : yield* request("GET", "/project").pipe(
                  Effect.flatMap((response) => response.json),
                  read(decodeProjects),
                );
          }),
        ),
      search: (host, { query, ...wanted }) => asking(host, () => searched(host.address, query ?? jqlOf(wanted))),
      move: (at, to) => asking(at, () => moveIssue(at, to)),
      people: (at, text) =>
        asking(at, (site) =>
          Effect.map(assignable(site, { issueKey: keyOf(at) }, text), (users) =>
            users.map((user) => ({ id: idOf(user), person: personOf(user) })),
          ),
        ),
      assign: (at, to) =>
        asking(at, (site) =>
          Effect.gen(function* () {
            const issueIdOrKey = keyOf(at);
            if (to === null) {
              // The client takes no `null`, which is how to say nobody.
              yield* request(
                "PUT",
                UrlPath.make`/issue/${issueIdOrKey}/assignee`,
                site._tag === "Cloud" ? { accountId: null } : { name: null },
              );
              return null;
            }
            const person = yield* personFor(site, { issueKey: issueIdOrKey }, to);
            yield* Jira.assignIssue({ issueIdOrKey, ...namedFor(site, idOf(person)) });
            return personOf(person);
          }),
        ),
    },
  } satisfies ForgeAdapter;
});
