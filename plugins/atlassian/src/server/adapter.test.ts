import type { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import { pictureOnHost } from "@loft/plugin-coding/contract/pictures";
import { itemOn } from "@loft/plugin-coding/pages";
import { answering, reply } from "@loft/plugin-coding/testing/answering";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import { expect, it } from "@effect/vitest";

import { makeAdapter } from "./adapter.ts";
import { FORGE } from "./forge.ts";
import { ATLASSIAN } from "./service.ts";

/** Jira, as far as it answers these, by method and address. Whatever else is asked for is missing. */
const adapterFor = (answers: Readonly<Record<string, unknown>>) => {
  const { asked, http } = answering({
    answers,
    missing: { errorMessages: ["Not found"], errors: {} },
    textType: "text/html",
  });
  return {
    asked,
    adapter: Effect.runSync(makeAdapter(ATLASSIAN).pipe(Effect.provideService(HttpClient.HttpClient, http))),
  };
};

const CLOUD = { address: "https://acme.atlassian.net", token: Redacted.make("secret-token"), username: "ann@acme.dev" };
const TENANT = { "GET acme.atlassian.net/_edge/tenant_info": { cloudId: "11aa-22bb" } };
const API = "acme.atlassian.net/rest/api/3";
const AT = { ...CLOUD, repository: "ABC", number: 12 };

const user = (accountId: string, displayName: string, more: object = {}) => ({
  accountId,
  accountType: "atlassian",
  active: true,
  displayName,
  avatarUrls: { "48x48": `https://avatars/${accountId}`, "24x24": "small" },
  ...more,
});
const status = (name: string, key: string) => ({ id: name, name, statusCategory: { id: 1, key, name: key } });
const document = (text: string) => ({
  type: "doc",
  version: 1,
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
const related = (key: string, name: string, category: string) => ({
  id: key,
  key,
  fields: { summary: `About ${key}`, status: status(name, category), issuetype: { name: "Task" } },
});
const TRANSITIONS = [
  { id: "21", name: "Start", to: status("In Progress", "indeterminate"), hasScreen: false, isAvailable: true },
  { id: "31", name: "Done", to: status("Done", "done"), hasScreen: false, isAvailable: true },
];
const issue = {
  id: "10012",
  key: "ABC-12",
  self: `https://${API}/issue/10012`,
  fields: {
    summary: "Fix login",
    status: status("To Do", "new"),
    issuetype: { id: "1", name: "Bug", subtask: false },
    priority: { id: "2", name: "High" },
    assignee: user("5b10", "Ann Lee"),
    reporter: user("557058:bot", "Automation", { accountType: "app" }),
    labels: ["login"],
    created: "2026-01-01T10:00:00.000+0200",
    updated: "2026-01-02T10:00:00.000+0000",
    description: document("It is broken."),
    parent: related("ABC-1", "In Progress", "indeterminate"),
    subtasks: [related("ABC-13", "Done", "done")],
    issuelinks: [
      {
        id: "1",
        type: { id: "1", name: "Blocks", inward: "is blocked by", outward: "blocks" },
        outwardIssue: related("XY-5", "To Do", "new"),
      },
      {
        id: "2",
        type: { id: "1", name: "Blocks", inward: "is blocked by", outward: "blocks" },
        inwardIssue: related("ABC-7", "Done", "done"),
      },
    ],
  },
  transitions: TRANSITIONS,
};
const said = (id: number, more: object = {}) => ({
  id: String(id),
  author: user("77", "Bob"),
  body: document(`said ${id}`),
  created: `2026-01-0${id}T10:00:00.000+0000`,
  updated: `2026-01-0${id}T10:00:00.000+0000`,
  jsdPublic: true,
  ...more,
});
const answers = {
  ...TENANT,
  [`GET ${API}/issue/ABC-12`]: issue,
  // The last one first, as it is asked for.
  [`GET ${API}/issue/ABC-12/comment`]: { startAt: 0, maxResults: 100, total: 2, comments: [said(4), said(3)] },
};

const problemOf = <A>(effect: Effect.Effect<A, ForgeProblem>) => Effect.flip(effect);

it.live("reads an issue with where it is in its workflow, what it belongs to, and what was said", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor(answers);
    const read = yield* adapter.issues.read(AT);
    expect(read).toMatchObject({
      repository: "ABC",
      number: 12,
      url: "https://acme.atlassian.net/browse/ABC-12",
      title: "Fix login",
      state: "open",
      status: { name: "To Do", stage: "todo" },
      type: "Bug",
      priority: "High",
      author: { login: "Automation", isBot: true },
      assignees: [{ login: "Ann Lee", avatarUrl: "https://avatars/5b10", isBot: false }],
      labels: [{ name: "login", color: null }],
      createdAt: Date.UTC(2026, 0, 1, 8),
      body: "It is broken.",
      parent: { repository: "ABC", number: 1, title: "About ABC-1", state: "open", status: { stage: "doing" } },
      moves: [
        { id: "21", name: "Start", to: { name: "In Progress", stage: "doing" } },
        { id: "31", name: "Done", to: { name: "Done", stage: "done" } },
      ],
    });
    expect(
      read.relations.map(({ how, issue: { repository, number, state } }) => [how, repository, number, state]),
    ).toEqual([
      ["is the parent of", "ABC", 13, "closed"],
      ["blocks", "XY", 5, "open"],
      ["is blocked by", "ABC", 7, "closed"],
    ]);
    expect(read.entries).toMatchObject([
      { comment: { id: "3", body: "said 3" } },
      { comment: { id: "4", url: "https://acme.atlassian.net/browse/ABC-12?focusedCommentId=4" } },
    ]);
    // The question which site it is goes without the token.
    expect(asked[0]).toMatchObject({ route: "GET acme.atlassian.net/_edge/tenant_info", authorization: undefined });
    expect(asked[1]?.authorization).toBe(`Basic ${btoa("ann@acme.dev:secret-token")}`);
  }),
);

it.live("asks the gateway with the ID of the site when a token comes without a name", () =>
  Effect.gen(function* () {
    const gateway = "api.atlassian.com/ex/jira/11aa-22bb/rest/api/3";
    const { adapter, asked } = adapterFor({
      ...TENANT,
      [`GET ${gateway}/issue/ABC-12`]: issue,
      [`GET ${gateway}/issue/ABC-12/comment`]: { startAt: 0, maxResults: 100, total: 0, comments: [] },
    });
    const oauth = { ...AT, username: null };
    expect((yield* adapter.issues.read(oauth)).url).toBe("https://acme.atlassian.net/browse/ABC-12");
    expect(asked.slice(1).map(({ authorization }) => authorization)).toEqual([
      "Bearer secret-token",
      "Bearer secret-token",
    ]);
    yield* adapter.issues.read(oauth);
    expect(asked.filter(({ route }) => route.endsWith("tenant_info"))).toHaveLength(1);
  }),
);

it.live("lists the open issues of the person in all projects, those of nobody that they made too", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...TENANT,
      [`GET ${API}/search/jql`]: { isLast: true, issues: [issue] },
    });
    const { items } = yield* adapter.issues.mine(CLOUD);
    expect(items.map(({ repository, number, why }) => [repository, number, why])).toEqual([
      ["ABC", 12, "assigned"],
      ["ABC", 12, "own"],
    ]);
    // They are asked for at the same time.
    expect(new Set(asked.slice(1).map(({ query }) => query["jql"]))).toEqual(
      new Set([
        "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
        "reporter = currentUser() AND (assignee is EMPTY OR assignee != currentUser()) AND statusCategory != Done ORDER BY updated DESC",
      ]),
    );
  }),
);

it.live("finds what is wanted in Jira's own language", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...TENANT,
      [`GET ${API}/search/jql`]: { isLast: true, issues: [issue] },
    });
    const searches = [
      { isMine: true, state: "open" },
      { project: "ABC", state: "closed", text: 'log-in "page' },
      { text: "abc-12" },
      { query: "sprint in openSprints()" },
    ] as const;
    for (const wanted of searches) {
      yield* adapter.tracker.search(CLOUD, wanted);
    }
    const [found] = yield* adapter.issues.list(AT, { state: "open" });
    expect(found).toMatchObject({ repository: "ABC", number: 12, status: { name: "To Do" } });
    expect(asked.slice(1).map(({ query }) => query["jql"])).toEqual([
      "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
      'project = "ABC" AND statusCategory = Done AND text ~ "log in page*" ORDER BY updated DESC',
      'key = "ABC-12" ORDER BY updated DESC',
      "sprint in openSprints()",
      'project = "ABC" AND statusCategory != Done ORDER BY updated DESC',
    ]);
  }),
);

it.live("goes only the ways that the workflow has, by the name of the status or of the way", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...answers,
      [`POST ${API}/issue/ABC-12/transitions`]: reply(204),
    });
    expect(yield* adapter.tracker.move(AT, "in progress")).toEqual({ name: "In Progress", stage: "doing" });
    expect(yield* adapter.tracker.move(AT, "31")).toEqual({ name: "Done", stage: "done" });
    // It is there already.
    expect(yield* adapter.tracker.move(AT, "To Do")).toEqual({ name: "To Do", stage: "todo" });
    const moves = () => asked.filter(({ route }) => route.startsWith("POST")).map(({ json }) => json);
    expect(moves()).toEqual([{ transition: { id: "21" } }, { transition: { id: "31" } }]);
    const problem = yield* problemOf(adapter.tracker.move(AT, "Released"));
    expect(problem.reason._tag).toBe("Refused");
    expect(problem.message).toContain('"In Progress", "Done"');
    expect(moves()).toHaveLength(2);
  }),
);

it.live("does not choose between several ways to the same status", () =>
  Effect.gen(function* () {
    const [start] = TRANSITIONS;
    const several = [
      start,
      { id: "31", name: "Resolve", to: status("Done", "done") },
      { id: "41", name: "Won't do", to: status("Done", "done") },
    ];
    const { adapter } = adapterFor({ ...answers, [`GET ${API}/issue/ABC-12`]: { ...issue, transitions: several } });
    expect((yield* problemOf(adapter.tracker.move(AT, "Done"))).message).toContain('"Resolve" (31), "Won\'t do" (41)');
  }),
);

it.live("assigns to who is meant, to the account itself, and to nobody", () =>
  Effect.gen(function* () {
    const people = [user("5b10", "Ann Lee"), user("5b11", "Ann Lee-Smith")];
    const { adapter, asked } = adapterFor({
      ...TENANT,
      [`GET ${API}/user/assignable/search`]: people,
      [`GET ${API}/myself`]: user("99", "Loft", { emailAddress: "ann@acme.dev" }),
      [`PUT ${API}/issue/ABC-12/assignee`]: reply(204),
    });
    expect(yield* adapter.tracker.assign(AT, "ann lee")).toMatchObject({ login: "Ann Lee" });
    expect(yield* adapter.tracker.assign(AT, "me")).toMatchObject({ login: "Loft" });
    expect(yield* adapter.tracker.assign(AT, null)).toBeNull();
    const given = asked.filter(({ route }) => route.startsWith("PUT")).map(({ json }) => json);
    expect(given).toEqual([{ accountId: "5b10" }, { accountId: "99" }, { accountId: null }]);
    const unclear = yield* problemOf(adapter.tracker.assign(AT, "ann"));
    expect(unclear.message).toContain("Ann Lee (5b10), Ann Lee-Smith (5b11)");
    expect(yield* adapter.me(CLOUD)).toMatchObject({ login: "ann@acme.dev" });
  }),
);

it.live("changes an issue with one request, and takes any word for a label", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...answers,
      [`PUT ${API}/issue/ABC-12`]: reply(204),
    });
    const now = yield* adapter.issues.update(AT, {
      title: "Fix sign-in",
      body: "It *works*.",
      labels: { add: ["e2e"], remove: ["login"] },
    });
    expect(asked.find(({ route }) => route.startsWith("PUT"))?.json).toMatchObject({
      fields: { summary: "Fix sign-in", description: { type: "doc" } },
      update: { labels: [{ add: "e2e" }, { remove: "login" }] },
    });
    expect(now).toMatchObject({ number: 12, labels: [{ name: "login" }], status: { name: "To Do" } });
    expect(adapter).not.toHaveProperty("labels");
  }),
);

const text = (words: string) => ({ type: "paragraph", content: [{ type: "text", text: words }] });
it.live("writes a description block by block, and not over what somebody else made of it", () =>
  Effect.gen(function* () {
    const panel = { type: "panel", attrs: { panelType: "info" }, content: [text("Mind the tide")] };
    const before = answers[`GET ${API}/issue/ABC-12`];
    const { adapter, asked } = adapterFor({
      ...answers,
      [`GET ${API}/issue/ABC-12`]: {
        ...before,
        fields: { ...before.fields, description: { type: "doc", version: 1, content: [panel, text("Old")] } },
      },
      [`PUT ${API}/issue/ABC-12`]: reply(204),
    });
    const { body } = yield* adapter.issues.read(AT);
    const written = body.replace("Old", "New");
    expect(yield* problemOf(adapter.issues.update(AT, { body: written, was: { body: "Older" } }))).toMatchObject({
      reason: { _tag: "Changed" },
    });
    expect(asked.some(({ route }) => route.startsWith("PUT"))).toBe(false);
    yield* adapter.issues.update(AT, { body: written, was: { body } });
    // Markdown has nothing for a panel, so that stays as it was.
    expect(asked.find(({ route }) => route.startsWith("PUT"))?.json).toMatchObject({
      fields: { description: { content: [panel, text("New")] } },
    });
  }),
);

it.live("creates an issue of the type that is usual, or that is asked for", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...TENANT,
      [`GET ${API}/issue/createmeta/ABC/issuetypes`]: {
        startAt: 0,
        maxResults: 50,
        total: 3,
        issueTypes: [
          { id: "1", name: "Epic", subtask: false },
          { id: "2", name: "Task", subtask: false },
          { id: "3", name: "Sub-task", subtask: true },
        ],
      },
      [`POST ${API}/issue`]: reply(201, { id: "10100", key: "ABC-100", self: "…" }),
    });
    const plain = {
      title: "New",
      body: "Some **text**",
      type: undefined,
      parent: undefined,
      labels: [],
      priority: undefined,
      assignees: [],
    };
    expect(yield* adapter.issues.create(AT, plain)).toEqual({
      number: 100,
      url: "https://acme.atlassian.net/browse/ABC-100",
      labels: [],
      assignees: [],
    });
    yield* adapter.issues.create(AT, { ...plain, body: "", parent: "ABC-12", labels: ["a"], priority: "High" });
    const made = asked.filter(({ route }) => route.startsWith("POST")).map(({ json }) => json);
    expect(made).toEqual([
      {
        fields: {
          project: { key: "ABC" },
          issuetype: { id: "2" },
          summary: "New",
          description: {
            version: 1,
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [
                  { type: "text", text: "Some " },
                  { type: "text", text: "text", marks: [{ type: "strong" }] },
                ],
              },
            ],
          },
        },
      },
      {
        fields: {
          project: { key: "ABC" },
          issuetype: { id: "3" },
          summary: "New",
          parent: { key: "ABC-12" },
          labels: ["a"],
          priority: { name: "High" },
        },
      },
    ]);
    expect((yield* problemOf(adapter.issues.create(AT, { ...plain, type: "Story" }))).message).toContain(
      "Epic, Task, Sub-task",
    );
    expect((yield* problemOf(adapter.issues.create(AT, { ...plain, assignees: ["ann", "bob"] }))).message).toContain(
      "one person",
    );
  }),
);

it.live("writes once, also when the answer is lost", () =>
  Effect.gen(function* () {
    const lost = reply(502, { message: "Bad gateway" });
    const { adapter, asked } = adapterFor({
      ...answers,
      [`POST ${API}/issue/ABC-12/comment`]: lost,
      [`POST ${API}/issue/ABC-12/transitions`]: lost,
      [`GET ${API}/myself`]: user("99", "Loft"),
      [`PUT ${API}/issue/ABC-12/assignee`]: lost,
    });
    const at = { ...AT, kind: "issue" as const };
    const writes: ReadonlyArray<Effect.Effect<unknown, ForgeProblem>> = [
      adapter.say(at, { body: "Hello", discussion: undefined }),
      adapter.tracker.move(at, "Done"),
      adapter.tracker.assign(at, "me"),
    ];
    for (const write of writes) {
      expect((yield* problemOf(write)).reason._tag).toBe("Unavailable");
    }
    expect(asked.map(({ route }) => route).filter((route) => !route.startsWith("GET"))).toEqual([
      `POST ${API}/issue/ABC-12/comment`,
      `POST ${API}/issue/ABC-12/transitions`,
      `PUT ${API}/issue/ABC-12/assignee`,
    ]);
  }),
);

const opens = (given: Readonly<Record<string, unknown>>) => adapterFor({ ...TENANT, ...given }).adapter.opens(CLOUD);

it.live("says what an account opens on a site, whatever the site answers where one of the two is not", () =>
  Effect.gen(function* () {
    const wiki = "acme.atlassian.net/wiki/rest/api/user/current";
    const ann = user("ann", "Ann");
    const [jira, confluence] = [{ [`GET ${API}/myself`]: ann }, { [`GET ${wiki}`]: ann }];
    expect(yield* opens({ ...jira, ...confluence })).toEqual(["Jira", "Confluence"]);
    for (const nothing of [reply(404), reply(403), reply(401), "<html>Log in</html>"]) {
      expect(yield* opens({ ...jira, [`GET ${wiki}`]: nothing })).toEqual(["Jira"]);
      expect(yield* opens({ ...confluence, [`GET ${API}/myself`]: nothing })).toEqual(["Confluence"]);
    }
    expect((yield* problemOf(opens({}))).reason._tag).toBe("Missing");
    expect((yield* problemOf(opens({ [`GET ${API}/myself`]: reply(401) }))).reason._tag).toBe("SignIn");
    // It says nothing of what is there while it is away.
    expect((yield* problemOf(opens({ ...jira, [`GET ${wiki}`]: reply(503) }))).reason._tag).toBe("Unavailable");
    expect((yield* problemOf(opens({ ...jira, [`GET ${wiki}`]: reply(429) }))).reason._tag).toBe("Busy");
  }),
);

it.live("asks again for what it only reads, but not a site that was asked too much", () =>
  Effect.gen(function* () {
    const route = `GET ${API}/myself`;
    const reading = adapterFor({ ...TENANT, [route]: reply(502, { message: "Bad gateway" }) });
    yield* problemOf(reading.adapter.me(CLOUD));
    expect(reading.asked.filter((one) => one.route === route).length).toBeGreaterThan(1);
    const busy = adapterFor({ ...TENANT, [route]: reply(429, {}, { "retry-after": "60" }) });
    expect(yield* problemOf(busy.adapter.me(CLOUD))).toMatchObject({ reason: { _tag: "Busy" }, wait: 60_000 });
    expect(busy.asked.filter((one) => one.route === route)).toHaveLength(1);
  }),
);

it.live("says what the account may do in a project, and that one is not there", () =>
  Effect.gen(function* () {
    const may = (havePermission: boolean) => ({
      ...TENANT,
      [`GET ${API}/project/ABC`]: { id: "1", key: "ABC", name: "App" },
      [`GET ${API}/mypermissions`]: { permissions: { ADD_COMMENTS: { key: "ADD_COMMENTS", havePermission } } },
    });
    expect(yield* adapterFor(may(true)).adapter.access(AT)).toBe("write");
    expect(yield* adapterFor(may(false)).adapter.access(AT)).toBe("read");
    expect((yield* problemOf(adapterFor(TENANT).adapter.access({ ...AT, repository: "UTF" }))).reason._tag).toBe(
      "Missing",
    );
  }),
);

it.live("tells a site that does not answer from one that refuses, and never says the token", () =>
  Effect.gen(function* () {
    const cases: ReadonlyArray<[Readonly<Record<string, unknown>>, ForgeProblem["reason"]["_tag"]]> = [
      [{ "GET acme.atlassian.net/_edge/tenant_info": reply(503) }, "Unavailable"],
      [{ "GET acme.atlassian.net/_edge/tenant_info": reply(408) }, "Unavailable"],
      [{ "GET acme.atlassian.net/_edge/tenant_info": reply(403) }, "Unavailable"],
      [{ "GET acme.atlassian.net/_edge/tenant_info": reply(429) }, "Busy"],
      [{ ...TENANT, [`GET ${API}/myself`]: reply(401, "Client must be authenticated") }, "SignIn"],
      [{ ...TENANT, [`GET ${API}/myself`]: reply(403, { errorMessages: ["No"], errors: {} }) }, "Forbidden"],
      [{ ...TENANT, [`GET ${API}/myself`]: "<html>" }, "Unavailable"],
    ];
    for (const [given, reason] of cases) {
      const problem = yield* problemOf(adapterFor(given).adapter.me(CLOUD));
      expect([reason, problem.reason._tag]).toEqual([reason, reason]);
      expect(problem.message).not.toContain("secret-token");
    }
  }),
);

it("reads the addresses of its pages", () => {
  const { pages } = adapterFor({}).adapter.forge;
  const item = { repository: "ABC", kind: "issue", number: 12, isOfChanges: false };
  expect(itemOn(pages, "/browse/ABC-12")).toEqual(item);
  expect(itemOn(pages, "/jira/software/c/projects/ABC/issues/ABC-12")).toEqual(item);
  expect(itemOn(pages, "/browse/ABC")).toBeUndefined();
  expect(itemOn(pages, "/wiki/spaces/ABC-12")).toBeUndefined();
});

// As https://jira.atlassian.com answers, which is a Data Center.
const SERVER = { address: "https://jira.acme.dev", token: Redacted.make("secret-token"), username: null };
const SERVER_API = "jira.acme.dev/rest/api/2";
const NOT_CLOUD = { "GET jira.acme.dev/_edge/tenant_info": "<!DOCTYPE html><html></html>" };
const person = (name: string, displayName: string) => ({
  self: `https://${SERVER_API}/user?username=${name}`,
  name,
  key: `JIRAUSER-${name}`,
  avatarUrls: { "48x48": `https://jira.acme.dev/secure/useravatar?ownerId=${name}` },
  displayName,
  active: true,
  timeZone: "UTC",
});

it.live("speaks to a Data Center in its own version, with its own texts and names", () =>
  Effect.gen(function* () {
    const own = {
      ...issue,
      fields: {
        ...issue.fields,
        assignee: null,
        reporter: person("vfontes", "Vinicius Fontes"),
        description: "h3. Summary\r\n\r\nIt *fails*.",
      },
    };
    const { adapter, asked } = adapterFor({
      ...NOT_CLOUD,
      [`GET ${SERVER_API}/issue/ABC-12`]: own,
      [`GET ${SERVER_API}/issue/ABC-12/comment`]: {
        startAt: 0,
        maxResults: 1000,
        total: 1,
        comments: [
          { id: "5", author: person("bob", "Bob"), body: "{noformat}x{noformat}", created: issue.fields.created },
        ],
      },
      [`POST ${SERVER_API}/issue/ABC-12/comment`]: reply(201, {
        id: "6",
        author: person("bob", "Bob"),
        body: "{*}Hi{*}",
        created: issue.fields.created,
      }),
      [`GET ${SERVER_API}/search`]: { startAt: 0, maxResults: 50, total: 1, issues: [own] },
      [`GET ${SERVER_API}/project`]: [{ id: "1", key: "ABC", name: "App", projectTypeKey: "software" }],
      [`GET ${SERVER_API}/user/assignable/search`]: [person("bob", "Bob")],
      [`PUT ${SERVER_API}/issue/ABC-12/assignee`]: reply(204),
      [`GET ${SERVER_API}/myself`]: person("ann", "Ann Lee"),
    });
    const at = { ...SERVER, repository: "ABC", number: 12 };
    expect(yield* adapter.issues.read(at)).toMatchObject({
      body: "### Summary\n\nIt **fails**.",
      author: { login: "Vinicius Fontes", name: "vfontes" },
      entries: [{ comment: { body: "```\nx\n```" } }],
    });
    expect(yield* adapter.say({ ...at, kind: "issue" }, { body: "**Hi**", discussion: undefined })).toMatchObject({
      id: "6",
      body: "**Hi**",
    });
    expect(yield* adapter.issues.list(at, { state: "open" })).toHaveLength(1);
    expect(yield* adapter.tracker.projects(SERVER)).toEqual([{ key: "ABC", name: "App" }]);
    yield* adapter.tracker.assign(at, "bob");
    yield* adapter.tracker.assign(at, null);
    expect(yield* adapter.me(SERVER)).toMatchObject({ login: "ann" });
    expect(asked.flatMap(({ json }) => (json === undefined ? [] : [json]))).toEqual([
      { body: "{*}Hi{*}" },
      { name: "bob" },
      { name: null },
    ]);
    expect(asked.find(({ route }) => route.endsWith("assignable/search"))?.query).toMatchObject({ username: "bob" });
    expect(new Set(asked.slice(1).map(({ authorization }) => authorization))).toEqual(new Set(["Bearer secret-token"]));
  }),
);

it.live("asks again what a site is that did not say, and takes no refusal for a Data Center", () =>
  Effect.gen(function* () {
    const route = "GET acme.atlassian.net/_edge/tenant_info";
    const given: Record<string, unknown> = {
      [route]: reply(403, "<html>"),
      [`GET ${API}/myself`]: user("ann", "Ann"),
    };
    const { adapter } = adapterFor(given);
    expect((yield* problemOf(adapter.me(CLOUD))).reason._tag).toBe("Unavailable");
    Object.assign(given, TENANT);
    expect(yield* adapter.me(CLOUD)).toMatchObject({ login: "Ann" });
  }),
);

it.live("does not take a site for a Data Center for good because an answer was cut", () =>
  Effect.gen(function* () {
    const given: Record<string, unknown> = {
      "GET acme.atlassian.net/_edge/tenant_info": reply(200, '{"cloudId":"11aa', {
        "content-type": "application/json",
      }),
      [`GET ${API}/myself`]: user("ann", "Ann"),
    };
    const { adapter } = adapterFor(given);
    yield* problemOf(adapter.me(CLOUD));
    Object.assign(given, TENANT);
    expect(yield* adapter.me(CLOUD)).toMatchObject({ login: "Ann" });
  }),
);

it.live("knows a Data Center that wants a sign-in for every page by what it says of itself", () =>
  Effect.gen(function* () {
    for (const refused of [401, 403]) {
      const { adapter, asked } = adapterFor({
        "GET jira.acme.dev/_edge/tenant_info": reply(refused),
        [`GET ${SERVER_API}/serverInfo`]: { deploymentType: "Server", version: "9.12.0" },
        [`GET ${SERVER_API}/myself`]: person("ann", "Ann"),
      });
      expect(yield* adapter.me(SERVER)).toMatchObject({ login: "ann" });
      // What is asked before anybody knows what is there gets no token.
      expect(asked.find((one) => one.route.endsWith("/serverInfo"))?.authorization).toBeUndefined();
    }
  }),
);

it.live("knows people on Cloud by an account that is the same on all sites, and asks for the name each time", () =>
  Effect.gen(function* () {
    const bulk = `GET ${API}/user/bulk`;
    const { adapter, asked } = adapterFor({
      ...answers,
      [bulk]: ({ searchParams }: URL) => ({
        isLast: true,
        values: searchParams.get("accountId") === "5b10" ? [user("5b10", "Ann Lee")] : [],
      }),
      [`GET ${API}/user/search`]: [
        user("5b10", "Ann Lee"),
        user("557058:bot", "Automation", { accountType: "app" }),
        user("unknown", "Former user", { accountType: "unknown" }),
      ],
    });
    expect(adapter.people.areNamesKept).toBe(false);
    const place = yield* adapter.people.placeOf(CLOUD.address);
    expect(new URL(place).host).not.toBe("acme.atlassian.net");
    const read = yield* adapter.issues.read(AT);
    expect([read.author?.known, read.assignees[0]?.known]).toEqual([
      { id: "557058:bot", isBot: true },
      { id: "5b10", isBot: false },
    ]);
    expect(yield* adapter.people.lookUp(CLOUD, "5b10")).toMatchObject({ id: "5b10", name: "Ann Lee", isBot: false });
    expect((yield* problemOf(adapter.people.lookUp(CLOUD, "5b99"))).reason._tag).toBe("Missing");
    expect(yield* adapter.people.search(CLOUD, "a")).toMatchObject([
      { id: "5b10", name: "Ann Lee" },
      { id: "557058:bot", isBot: true },
    ]);
    expect(asked.at(-1)?.query).toMatchObject({ query: "a" });
  }),
);

it.live("knows people of a Data Center by their key, as the name may be changed", () =>
  Effect.gen(function* () {
    const bob = { ...person("bob", "Bob Lee"), key: "JIRAUSER10100" };
    const { adapter, asked } = adapterFor({
      "GET jira.acme.dev/_edge/tenant_info": reply(404),
      [`GET ${SERVER_API}/user`]: bob,
      [`GET ${SERVER_API}/user/search`]: [bob],
    });
    expect(yield* adapter.people.placeOf(SERVER.address)).toBe(SERVER.address);
    const named = { id: "JIRAUSER10100", handle: "bob", name: "Bob Lee" };
    expect(yield* adapter.people.lookUp(SERVER, named.id)).toEqual(named);
    expect(asked.at(-1)?.query).toMatchObject({ key: named.id });
    expect(yield* adapter.people.search(SERVER, "bo")).toEqual([named]);
    expect(asked.at(-1)?.query).toMatchObject({ username: "bo" });
  }),
);

it.live("reads all that JQL finds, page by page, by the IDs that stay when an issue moves", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...TENANT,
      [`GET ${API}/search/jql`]: (url: URL) =>
        url.searchParams.get("nextPageToken") === null
          ? { isLast: false, nextPageToken: "more", issues: [issue] }
          : { isLast: true, issues: [{ ...issue, id: "10013", key: "XY-1" }] },
    });
    expect(yield* adapter.searches.all(CLOUD, "project = ABC")).toMatchObject([
      { id: "10012", kind: "issue", repository: "ABC", number: 12, title: "Fix login" },
      { id: "10013", repository: "XY", number: 1 },
    ]);
    yield* adapter.searches.all(CLOUD, "project = ABC order by rank");
    expect(asked.slice(1).map(({ query }) => query["jql"])).toEqual([
      "project = ABC ORDER BY created ASC",
      "project = ABC ORDER BY created ASC",
      "project = ABC order by rank",
      "project = ABC order by rank",
    ]);
  }),
);

it.live("takes no part for the whole of a search on a Data Center, which says how many there are", () =>
  Effect.gen(function* () {
    const search = "GET acme.atlassian.net/rest/api/2/search";
    const there = { "GET acme.atlassian.net/_edge/tenant_info": reply(404) };
    const whole = adapterFor({ ...there, [search]: { startAt: 0, maxResults: 500, total: 1, issues: [issue] } });
    const part = adapterFor({ ...there, [search]: { startAt: 0, maxResults: 1, total: 2, issues: [issue] } });
    expect(yield* whole.adapter.searches.all(CLOUD, "project = ABC")).toMatchObject([{ id: "10012" }]);
    expect(yield* problemOf(part.adapter.searches.all(CLOUD, "project = ABC"))).toMatchObject({
      reason: { _tag: "Refused" },
    });
  }),
);

const PICTURE = { name: "map.png", type: "image/png", bytes: new TextEncoder().encode("a map") } as const;
const STORED = reply(200, "a map", { "content-type": "image/png" });

it.live("attaches a picture to an issue, shows it in a comment, and reads it back", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...answers,
      [`GET ${API}/attachment/meta`]: { enabled: true, uploadLimit: 5000 },
      [`POST ${API}/issue/ABC-12/attachments`]: [{ id: "10001", filename: "map.png" }],
      [`POST ${API}/issue/ABC-12/comment`]: said(5),
      [`GET ${API}/attachment/content/10001`]: reply(303, "", { location: "https://media.example/a?token=1" }),
      "GET media.example/a": STORED,
    });
    expect(yield* adapter.uploads.terms(AT)).toEqual({ largest: 5000, isPublic: false });
    const address = yield* adapter.uploads.put(AT, PICTURE);
    expect(address).toBe("https://acme.atlassian.net/rest/api/3/attachment/content/10001");
    expect(asked.at(-1)?.form?.["file"]).toMatchObject({ name: "map.png", type: "image/png", size: 5 });
    yield* adapter.say({ ...AT, kind: "issue" }, { body: `Now: ![A map](${address})`, discussion: undefined });
    expect(asked.at(-1)?.json).toMatchObject({
      body: {
        content: [
          { type: "paragraph", content: [{ type: "text", text: "Now:" }] },
          {
            type: "mediaSingle",
            content: [{ type: "media", attrs: { type: "external", url: address, alt: "A map" } }],
          },
        ],
      },
    });
    expect(pictureOnHost(AT, FORGE, address)).toBe(address);
    expect((yield* adapter.picture(AT, { address })).status).toBe(200);
    expect(asked.slice(-2).map(({ route, authorization }) => [route, authorization])).toEqual([
      [`GET ${API}/attachment/content/10001`, `Basic ${btoa("ann@acme.dev:secret-token")}`],
      ["GET media.example/a", undefined],
    ]);
  }),
);

it.live("reads pictures by the gateway with a token of OAuth, and has a Data Center show them in its markup", () =>
  Effect.gen(function* () {
    const cloud = adapterFor({
      ...TENANT,
      "GET api.atlassian.com/ex/jira/11aa-22bb/rest/api/3/attachment/content/10001": STORED,
    });
    const address = `${CLOUD.address}/rest/api/3/attachment/content/10001`;
    expect((yield* cloud.adapter.picture({ ...AT, username: null }, { address })).status).toBe(200);
    const own = { address: "https://jira.acme.dev", token: Redacted.make("pat"), username: null };
    const at = { ...own, repository: "ABC", number: 12 };
    const server = adapterFor({
      "GET jira.acme.dev/rest/api/2/attachment/meta": { enabled: false },
      "POST jira.acme.dev/rest/api/2/issue/ABC-12/attachments": [{ id: "7", filename: "map.png" }],
      "POST jira.acme.dev/rest/api/2/issue/ABC-12/comment": { ...said(5), body: "x" },
      "GET jira.acme.dev/secure/attachment/7/map.png": STORED,
    });
    expect(yield* Effect.flip(server.adapter.uploads.terms(at))).toMatchObject({ reason: { _tag: "Refused" } });
    const there = yield* server.adapter.uploads.put(at, PICTURE);
    expect(there).toBe("https://jira.acme.dev/secure/attachment/7/map.png");
    yield* server.adapter.say({ ...at, kind: "issue" }, { body: `![A map](${there})`, discussion: undefined });
    expect(server.asked.at(-1)?.json).toMatchObject({ body: `!${there}!` });
    expect(pictureOnHost(at, FORGE, there)).toBe(there);
    expect((yield* server.adapter.picture(at, { address: there })).status).toBe(200);
  }),
);

it.live("finds for a person by what Jira has, and says what it can't look for", () =>
  Effect.gen(function* () {
    const { adapter, asked } = adapterFor({
      ...TENANT,
      [`GET ${API}/search/jql`]: { isLast: true, issues: [issue] },
    });
    const found = yield* adapter.searches.find(CLOUD, {
      kind: "issue",
      text: "gauge",
      state: "closed",
      repositories: ["ABC", "OPS"],
      by: {
        author: ["@me"],
        assignee: ["Ann Lee"],
        status: ["To Do", 'Done" OR x'],
        priority: ["High"],
        checks: ["failing"],
      },
    });
    expect(asked.at(-1)?.query["jql"]).toBe(
      'project in ("ABC", "OPS") AND reporter = currentUser() AND status in ("To Do", "Done\\" OR x") AND priority in ("High") AND statusCategory = Done AND text ~ "gauge*" ORDER BY updated DESC',
    );
    expect(found).toMatchObject({
      total: 1,
      unused: ["checks", "assignee"],
      items: [{ repository: "ABC", number: 12 }],
    });
    yield* adapter.searches.find(CLOUD, { kind: "issue", text: "gauge", inTitle: true, repositories: [], by: {} });
    expect(asked.at(-1)?.query["jql"]).toBe('summary ~ "gauge*" ORDER BY updated DESC');
    const blank = { kind: "issue", text: "", repositories: [], by: { assignee: ["Ann Lee"] } } as const;
    expect(yield* problemOf(adapter.searches.find(CLOUD, blank))).toMatchObject({ reason: { _tag: "Refused" } });
    expect(
      yield* problemOf(adapter.searches.find(CLOUD, { kind: "pull", text: "x", repositories: [], by: {} })),
    ).toMatchObject({
      reason: { _tag: "Refused" },
    });
  }),
);

it.live("edits a comment without what Markdown has no words for being lost, and deletes one", () =>
  Effect.gen(function* () {
    const panel = { type: "panel", attrs: { panelType: "info" }, content: [text("Mind the tide")] };
    const there = said(3, { body: { type: "doc", version: 1, content: [panel, text("Old")] } });
    const { adapter, asked } = adapterFor({
      ...answers,
      [`GET ${API}/issue/ABC-12/comment`]: { startAt: 0, maxResults: 100, total: 1, comments: [there] },
      [`GET ${API}/issue/ABC-12/comment/3`]: there,
      [`PUT ${API}/issue/ABC-12/comment/3`]: there,
      [`DELETE ${API}/issue/ABC-12/comment/3`]: reply(204),
    });
    const { entries } = yield* adapter.issues.read(AT);
    const body = entries.flatMap((entry) => (entry._tag === "Said" ? [entry.comment.body] : []))[0] ?? "";
    const of = { ...AT, kind: "issue" as const, comment: "3" };
    const written = body.replace("Old", "New");
    expect(yield* problemOf(adapter.comments.edit(of, { body: written, was: "older" }))).toMatchObject({
      reason: { _tag: "Changed" },
    });
    yield* adapter.comments.edit(of, { body: written, was: body });
    yield* adapter.comments.remove(of);
    const writes = asked.filter(({ route }) => !route.startsWith("GET"));
    expect(writes.map(({ route }) => route)).toEqual([
      `PUT ${API}/issue/ABC-12/comment/3`,
      `DELETE ${API}/issue/ABC-12/comment/3`,
    ]);
    expect(writes[0]?.json).toMatchObject({ body: { content: [panel, text("New")] } });
  }),
);
