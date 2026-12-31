// @module-tag database
import { mentionHref } from "@loft/domain/Mention";
import { PluginId } from "@loft/domain/Plugin";
import { MethodId, ServiceId } from "@loft/domain/Connection";
import { onlyIn } from "@loft/domain/Zones";
import { serve } from "@loft/mcp/testing/servers";
import { atlassianPluginAt } from "@loft/plugin-atlassian/server/plugin";
import { ForgeKind } from "@loft/plugin-coding/contract/Forge";
import { codingPlugin } from "@loft/plugin-coding/server/plugin";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { Connections } from "../src/credentials/Connections.ts";
import { Projects } from "../src/projects/Projects.ts";
import { forFile } from "./support/forFile.ts";
import { codingApp } from "./support/kits/forgeKit.ts";
import { thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { saveZone } from "./support/saidSettings.ts";
import { use } from "./support/tools.ts";

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));
const Sent = Schema.Struct({
  title: Schema.optionalKey(Schema.String),
  spaceId: Schema.optionalKey(Schema.String),
  parentId: Schema.optionalKey(Schema.String),
  pageId: Schema.optionalKey(Schema.String),
  version: Schema.optionalKey(Schema.Struct({ number: Schema.Int })),
  body: Schema.Struct({ value: Schema.fromJsonString(Schema.Unknown) }),
});
const decodeSent = Schema.decodeUnknownSync(Schema.fromJsonString(Sent));

const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
const document = (...content: ReadonlyArray<object>) => ({ type: "doc", version: 1, content });
const TOC = { type: "extension", attrs: { extensionType: "core", extensionKey: "toc" } };
const inAdf = (value: object) => ({
  atlas_doc_format: { representation: "atlas_doc_format", value: JSON.stringify(value) },
});
const version = (number: number, authorId = "ann") => ({ number, authorId, createdAt: "2026-01-02T10:00:00.000Z" });
const links = (id: string) => ({ webui: `/spaces/TIDE/pages/${id}/Tides` });

const asked: Array<{ readonly route: string; readonly query: URLSearchParams; readonly body: string }> = [];
const sent = (route: string) => asked.filter((one) => one.route === route).map(({ body }) => decodeSent(body));

/** What the site has, for tests to change. */
const has = { jira: true };
const site = await forFile(
  serve(() =>
    Effect.fnUntraced(function* (request: Request) {
      const { pathname, searchParams: query } = new URL(request.url);
      const route = `${request.method} ${pathname}`;
      const body = yield* Effect.promise(() => request.text());
      asked.push({ route, query, body });
      const page = {
        id: "123",
        status: "current",
        title: "Tides",
        spaceId: "7",
        version: version(4),
        body: inAdf(document(TOC, paragraph("High tide is at six."))),
        _links: links("123"),
      };
      const comment = (id: string, text: string, by: string) => ({
        id,
        version: version(1, by),
        body: inAdf(document(paragraph(text))),
        _links: { webui: `/spaces/TIDE/pages/123?focusedCommentId=${id}` },
      });
      const answers: Readonly<Record<string, unknown>> = {
        "GET /_edge/tenant_info": { cloudId: "11aa" },
        ...(has.jira
          ? { "GET /rest/api/3/myself": { accountId: "ann", displayName: "Ann Lee", emailAddress: "ann@acme.dev" } }
          : {}),
        "GET /wiki/rest/api/user/current": { accountId: "ann", displayName: "Ann Lee", email: "ann@acme.dev" },
        "GET /wiki/rest/api/search": {
          results: [
            {
              content: { id: "124", type: "page", status: "current", title: "Moon" },
              title: "Moon",
              excerpt: "It pulls",
              url: "/spaces/TIDE/pages/124/Moon",
              lastModified: "2026-01-02T10:00:00.000Z",
            },
          ],
        },
        "GET /wiki/rest/api/user/bulk": {
          results: [
            { accountId: "ann", displayName: "Ann Lee" },
            { accountId: "bob", displayName: "Bob" },
          ],
        },
        "GET /wiki/api/v2/pages/123": page,
        "PUT /wiki/api/v2/pages/123": { ...page, version: version(5) },
        "POST /wiki/api/v2/pages": { ...page, id: "125", title: "Neap", version: version(1), _links: links("125") },
        "GET /wiki/api/v2/pages/123/footer-comments": { results: [comment("9", "Which harbour?", "bob")], _links: {} },
        "GET /wiki/api/v2/footer-comments/9/children": { results: [comment("10", "Ours", "ann")], _links: {} },
        "GET /wiki/api/v2/pages/123/inline-comments": { results: [], _links: {} },
        "POST /wiki/api/v2/footer-comments": comment("11", "Thanks", "ann"),
      };
      const answer = answers[route];
      return answer === undefined
        ? Response.json({ message: `Nothing at ${route}` }, { status: 404 })
        : Response.json(answer);
    }),
  ),
);

/** A thread in a zone with an account on the site. */
const working = Effect.gen(function* () {
  const { id: zoneId, name } = yield* zone;
  yield* saveZone(zoneId, { name, settings: { equipment: { "*": "on" } } });
  const credential = yield* (yield* Connections).connect({
    service: ServiceId.make("atlassian"),
    address: site,
    method: MethodId.make("api-token"),
    name: null,
    zones: onlyIn(zoneId),
    again: null,
    value: { _tag: "Login", username: "ann@acme.dev", password: Redacted.make("token") },
  });
  const { accounts } = yield* codingApp.services;
  const { opens, person } = yield* accounts.add({ kind: ForgeKind.make("atlassian"), address: site, credential });
  const project = yield* (yield* Projects).make({ parentId: null, zoneId, name: "tides", settings: {} });
  return { ...(yield* thread([], project.id)), opens, login: person.login };
});

layer(LoftTest({ plugins: [codingPlugin, atlassianPluginAt({ auth: site, api: site }), codingApp.plugin] }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("finds pages by words, and reads one with what is below it and what was said", () =>
    Effect.gen(function* () {
      const { id } = yield* working;
      const found = yield* use(id, "confluence__search", { text: 'the "spring" tide' });
      const search = asked.findLast(({ route }) => route === "GET /wiki/rest/api/search");
      const read = yield* use(id, "confluence__read", { page: "123", comments: true });
      expect(decodeJson(found.text)).toEqual([
        expect.objectContaining({ page: "124", title: "Moon", url: `${site}/wiki/spaces/TIDE/pages/124/Moon` }),
      ]);
      expect(search?.query.get("cql")).toBe(String.raw`type = page AND text ~ "the \"spring\" tide"`);
      expect(decodeJson(read.text)).toMatchObject({
        page: "123",
        version: 4,
        by: "Ann Lee",
        text: "*(macro toc, not shown here)*\n\nHigh tide is at six.",
        children: [{ page: "124", title: "Moon" }],
        comments: [
          {
            comment: "9",
            said: [
              { by: "Bob", text: "Which harbour?" },
              { by: "Ann Lee", text: "Ours" },
            ],
          },
        ],
      });
    }),
  );

  it.effect("changes a page by its version, and keeps what Markdown cannot show", () =>
    Effect.gen(function* () {
      const { id } = yield* working;
      const edits = [{ old: "at six", new: "at seven" }];
      const late = yield* use(id, "confluence__write", { page: "123", version: 3, edits });
      const wrong = yield* use(id, "confluence__write", {
        page: "123",
        version: 4,
        edits: [{ old: "at noon", new: "" }],
      });
      const refusedAll = sent("PUT /wiki/api/v2/pages/123");
      const changed = yield* use(id, "confluence__write", { page: "123", version: 4, edits });
      expect(late).toMatchObject({ isError: true, text: expect.stringContaining("version 4") });
      expect(wrong).toMatchObject({ isError: true, text: expect.stringContaining("at noon") });
      expect(refusedAll).toEqual([]);
      expect(decodeJson(changed.text)).toMatchObject({ page: "123", version: 5 });
      expect(sent("PUT /wiki/api/v2/pages/123")).toMatchObject([
        { title: "Tides", version: { number: 5 }, body: { value: document(TOC, paragraph("High tide is at seven.")) } },
      ]);
    }),
  );

  it.effect("makes a page under another one, and comments", () =>
    Effect.gen(function* () {
      const { id } = yield* working;
      const made = yield* use(id, "confluence__write", { under: "123", title: "Neap", text: "Small tides." });
      const said = yield* use(id, "confluence__comment", { page: "123", text: "Thanks" });
      expect(decodeJson(made.text)).toMatchObject({ page: "125", version: 1 });
      expect(sent("POST /wiki/api/v2/pages")).toMatchObject([
        { title: "Neap", spaceId: "7", parentId: "123", body: { value: document(paragraph("Small tides.")) } },
      ]);
      expect(decodeJson(said.text)).toEqual({ url: `${site}/wiki/spaces/TIDE/pages/123?focusedCommentId=11` });
      expect(sent("POST /wiki/api/v2/footer-comments")).toMatchObject([{ pageId: "123" }]);
    }),
  );

  it.effect("reads no page of a site that it has no account on", () =>
    Effect.gen(function* () {
      const { id } = yield* working;
      const before = asked.length;
      const page = { plugin: PluginId.make("atlassian"), kind: "page", id: "other.atlassian.net/123" };
      const seen = [
        yield* use(id, "read_mention", { link: mentionHref(page) }),
        yield* use(id, "confluence__read", { page: "https://other.atlassian.net/wiki/spaces/A/pages/123/B" }),
      ];
      expect(seen).toMatchObject([
        { isError: true, text: expect.stringContaining("no account on other.atlassian.net") },
        { isError: true, text: expect.stringContaining("no account on other.atlassian.net") },
      ]);
      expect(asked).toHaveLength(before);
    }),
  );

  it.effect("works with a site that has no Jira, and looks for no issues there", () =>
    Effect.gen(function* () {
      const both = yield* working;
      has.jira = false;
      const alone = yield* Effect.ensuring(
        working,
        Effect.sync(() => {
          has.jira = true;
        }),
      );
      const seen = {
        both: yield* use(both.id, "issues__list", {}),
        issues: yield* use(alone.id, "issues__list", {}),
        page: yield* use(alone.id, "confluence__read", { page: "123" }),
      };
      expect([both.opens, alone.opens]).toEqual([["Jira", "Confluence"], ["Confluence"]]);
      expect(alone.login).toBe("ann@acme.dev");
      expect(seen.both.text).not.toContain("not available");
      expect(seen.issues.text).toContain("not available");
      expect(seen.page).toMatchObject({ isError: false });
    }),
  );
});
