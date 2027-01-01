import * as Confluence from "@distilled.cloud/confluence";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { Person } from "@loft/plugin-coding/contract/Forge";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import { accepted } from "@loft/plugin-coding/contract/problem";
import * as JsonText from "@loft/utils/JsonText";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import type { AdfDocument } from "./markdownToAdf.ts";

// What Loft asks a Confluence. The client leaves open what is in an answer, so what counts is read here.

/** The most that is found by a search, and the most comments that begin a conversation. */
const FOUND = 25;
const COMMENTS = 50;

const Links = Schema.Struct({ webui: Schema.String });
const Adf = Schema.Struct({ atlas_doc_format: Schema.Struct({ value: Schema.fromJsonString(Schema.Json) }) });
const Version = Schema.Struct({
  number: Schema.Int,
  createdAt: Schema.String,
  authorId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const shown = { id: Schema.String, title: Schema.String, spaceId: Schema.String, version: Version, links: Links };
const NAMES = { links: "_links" } as const;
const Page = Schema.Struct(shown).pipe(Schema.encodeKeys(NAMES));
const WholePage = Schema.Struct({ ...shown, body: Adf }).pipe(Schema.encodeKeys(NAMES));
export type WholePage = typeof WholePage.Type;
const Comment = Schema.Struct({ id: Schema.String, version: Version, body: Adf });
type Comment = typeof Comment.Type;
const Found = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      content: Schema.optionalKey(Schema.Struct({ id: Schema.String, title: Schema.String })),
      excerpt: Schema.optionalKey(Schema.String),
      url: Schema.String,
      lastModified: Schema.optionalKey(Schema.String),
    }),
  ),
});
const Users = Schema.Struct({
  results: Schema.Array(Schema.Struct({ accountId: Schema.String, displayName: Schema.optionalKey(Schema.String) })),
});

const Me = Schema.Struct({
  accountId: Schema.String,
  accountType: Schema.optionalKey(Schema.String),
  displayName: Schema.optionalKey(Schema.String),
  email: Schema.optionalKey(Schema.String),
});

const decodeMe = Schema.decodeUnknownEffect(Me);
const decodePage = Schema.decodeUnknownEffect(Page);
const decodeWhole = Schema.decodeUnknownEffect(WholePage);
const decodeComments = Schema.decodeUnknownEffect(Schema.Array(Comment));
const decodeSaid = Schema.decodeUnknownEffect(Schema.Struct({ links: Links }).pipe(Schema.encodeKeys(NAMES)));
const decodeFound = Schema.decodeUnknownEffect(Found);
const decodeUsers = Schema.decodeUnknownEffect(Users);

const read =
  <From, To>(decode: (answer: From) => Effect.Effect<To, Schema.SchemaError>) =>
  <E, R>(effect: Effect.Effect<From, E, R>): Effect.Effect<To, E | ForgeProblem, R> =>
    Effect.flatMap(effect, (answer) =>
      Effect.catchTag(
        decode(answer),
        "SchemaError",
        () =>
          new ForgeProblem({
            reason: { _tag: "Unavailable" },
            detail: "Confluence answered with something that Loft cannot read",
          }),
      ),
    );

/** Version 2 of the API has no search and no people, so these are asked in the one before it. */
const get = Effect.fnUntraced(function* (path: string) {
  const { baseUrl, authorization } = yield* Effect.flatten(Confluence.Credentials);
  const http = yield* HttpClient.HttpClient;
  const { json } = yield* HttpClientRequest.get(`${baseUrl}/wiki/rest/api${path}`).pipe(
    HttpClientRequest.setHeader("authorization", Redacted.value(authorization)),
    HttpClientRequest.acceptJson,
    http.execute,
    Effect.flatMap(accepted("Confluence")),
  );
  return yield* json;
});

/** Whose account it is. Pictures need a sign-in of their own there. */
export const me = get("/user/current").pipe(
  read(decodeMe),
  Effect.map(({ accountId, accountType, displayName, email = "" }): Person => {
    const isBot = accountType === "app";
    return {
      login: email === "" ? (displayName ?? accountId) : email,
      name: displayName ?? null,
      avatarUrl: null,
      isBot,
      known: { id: accountId, isBot },
    };
  }),
);

const body = (document: AdfDocument) => ({ representation: "atlas_doc_format", value: JsonText.of(document) });

/** Words as CQL has them, in a text of its own. */
const quoted = (words: string): string => `"${words.replaceAll(/[\\"]/g, "\\$&")}"`;
export const cqlOf = (words: string): string => `type = page AND text ~ ${quoted(words)}`;

export const search = (cql: string) =>
  get(UrlPath.make`/search?cql=${cql}&limit=${String(FOUND)}&excerpt=indexed_unescaped`).pipe(
    read(decodeFound),
    // A search may find spaces and people too.
    Effect.map(({ results }) =>
      results.flatMap(({ content, ...one }) => (content === undefined ? [] : [{ ...one, ...content }])),
    ),
  );
export const childrenOf = (id: string) => search(`type = page AND parent = ${id}`);

export const readPage = (id: string) =>
  Confluence.getPage({ id: Number(id), body_format: "atlas_doc_format" }).pipe(read(decodeWhole));

export const createPage = (
  { spaceId, id: parentId }: Pick<WholePage, "spaceId" | "id">,
  { title, document }: { readonly title: string; readonly document: AdfDocument },
) =>
  Confluence.createPage({ spaceId, parentId, status: "current", title, body: body(document) }).pipe(read(decodePage));

/** Refused where there is another version by now. */
export const updatePage = (
  id: string,
  { title, document, version }: { readonly title: string; readonly document: AdfDocument; readonly version: number },
) =>
  Confluence.updatePage({
    id: Number(id),
    status: "current",
    title,
    body: body(document),
    version: { number: version + 1 },
  }).pipe(read(decodePage));

/** Below a page, or as an answer to a comment. */
export const say = (at: { readonly pageId: string } | { readonly parentCommentId: string }, document: AdfDocument) =>
  Confluence.createFooterComment({ ...at, body: body(document) }).pipe(read(decodeSaid));

const withAnswers = <E, R>(
  begun: Effect.Effect<ReadonlyArray<Comment>, E, R>,
  answersTo: (id: number) => Effect.Effect<ReadonlyArray<Comment>, E, R>,
) =>
  Effect.flatMap(
    begun,
    Effect.forEach(
      (first) => Effect.map(answersTo(Number(first.id)), (answers) => ({ id: first.id, said: [first, ...answers] })),
      { concurrency: 5 },
    ),
  );
const comments = <E, R>(all: Stream.Stream<unknown, E, R>) => upTo(all, COMMENTS).pipe(read(decodeComments));
const WANTED = { body_format: "atlas_doc_format", limit: COMMENTS } as const;

/** What was said below a page, each with its answers. */
export const commentsBelow = (page: string) =>
  withAnswers(comments(Confluence.getPageFooterComments.items({ id: Number(page), ...WANTED })), (id) =>
    comments(Confluence.getFooterCommentChildren.items({ id, ...WANTED })),
  );
/** The same of what was said about a part of its text. */
export const commentsWithin = (page: string) =>
  withAnswers(comments(Confluence.getPageInlineComments.items({ id: Number(page), ...WANTED })), (id) =>
    comments(Confluence.getInlineCommentChildren.items({ id, ...WANTED })),
  );

/** How people are called, by their IDs. Without the right to see them, nobody is. */
export const namesOf = Effect.fnUntraced(function* (ids: ReadonlyArray<string | null | undefined>) {
  const all = [...new Set(ids)].filter((id) => id !== null && id !== undefined);
  if (all.length === 0) {
    return new Map<string, string>();
  }
  const query = all.map((id) => UrlPath.make`accountId=${id}`).join("&");
  const found = yield* Effect.option(get(`/user/bulk?${query}`).pipe(read(decodeUsers)));
  const users = Option.match(found, { onNone: () => [], onSome: ({ results }) => results });
  return new Map(users.flatMap(({ accountId, displayName }) => (displayName ? [[accountId, displayName]] : [])));
});
