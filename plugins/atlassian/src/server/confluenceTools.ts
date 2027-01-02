import type { Account, ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Mentions } from "@loft/plugin/server/Mentions";
import { People } from "@loft/plugin/server/People";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import { Tools } from "@loft/plugin/server/Tools";
import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { PAGE, addressOfPage, pageOfId } from "../confluencePage.ts";
import { adfToMarkdown } from "./adfToMarkdown.ts";
import { refused } from "./answers.ts";
import { changedAdf } from "./changedAdf.ts";
import * as Confluence from "./confluence.ts";
import { makeConfluenceAccounts } from "./confluenceAccounts.ts";
import type { MeantPage } from "./confluenceAccounts.ts";
import { FORGE } from "./forge.ts";
import { markdownToAdf } from "./markdownToAdf.ts";
import type { Atlassian } from "./service.ts";
import { makeSites } from "./site.ts";
import type { ConfluenceContext } from "./site.ts";

/** The most characters of a page in one answer. */
const LONGEST = 40_000;

const Named = { page: Schema.String.annotate({ description: "Its number" }), title: Schema.String };
const Said = Schema.Struct({
  by: Schema.String,
  at: Schema.String.annotate({ description: "ISO 8601" }),
  text: Schema.String,
});
const FoundPage = Schema.Struct({
  ...Named,
  url: Schema.String,
  updated: Schema.NullOr(Schema.String),
  excerpt: Schema.String,
});
const ReadPage = Schema.Struct({
  ...Named,
  url: Schema.String,
  version: Schema.Int,
  by: Schema.String,
  updated: Schema.String.annotate({ description: "ISO 8601" }),
  text: Schema.String.annotate({ description: "Markdown" }),
  next: Schema.optionalKey(Schema.Int.annotate({ description: "There is more: read on `from` there" })),
  children: Schema.Array(Schema.Struct(Named)),
  comments: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        comment: Schema.String.annotate({ description: "By which it is answered" }),
        said: Schema.Array(Said),
      }),
    ),
  ),
});
const WrittenPage = Schema.Struct({ ...Named, url: Schema.String, version: Schema.Int });

const As = { account: Schema.optionalKey(Schema.String) };
const Meant = { page: Schema.NonEmptyString.annotate({ description: "Its address or number" }), ...As };
const Text = Schema.NonEmptyString.annotate({ description: "Markdown" });

const SOMEBODY = "somebody";

type Edit = { readonly old: string; readonly new: string };

/** Each has to be there once, or it would change another place than the one that is meant. */
const edited = Effect.fnUntraced(function* (text: string, edits: ReadonlyArray<Edit>) {
  let now = text;
  for (const { old, new: next } of edits) {
    const [before = "", after, ...others] = now.split(old);
    if (after === undefined) {
      return yield* refused(`The page does not have this text: ${old}`);
    }
    if (others.length > 0) {
      return yield* refused(`The page has this text more than once, so say more of it: ${old}`);
    }
    now = `${before}${next}${after}`;
  }
  return now;
});

const urlOf = (site: string, path: string) => `${site}/wiki${path}`;

const writtenAs = (
  site: string,
  { id, title, links, version }: Pick<Confluence.WholePage, "id" | "title" | "links" | "version">,
): typeof WrittenPage.Type => ({ page: id, title, url: urlOf(site, links.webui), version: version.number });

const failing = <A, R>(run: Effect.Effect<A, ForgeProblem, R>) =>
  run.pipe(
    Effect.map((value) => ({ value })),
    Effect.catchTag("ForgeProblem", Tool.toFailure),
  );

/** Pages of Confluence for agents: by tools, and where a message speaks of one. */
export const confluence = (atlassian: Atlassian) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const { askingConfluence } = yield* makeSites(atlassian);
      const { accounts, areThere, one, page: meant, spokenPage } = yield* makeConfluenceAccounts();
      const people = yield* People;

      const ask = Effect.fnUntraced(function* <A, E extends { readonly _tag: string; readonly message: string }>(
        { id }: Account,
        what: Effect.Effect<A, E, ConfluenceContext>,
      ) {
        const { threadId } = yield* Caller;
        return yield* accounts.ask(id, (_adapter, host) => askingConfluence(host, what), threadId);
      });
      /** Whom a text names is named there as Atlassian does it. */
      const outgoing = ({ id }: Account, text: string) => people.written(text, { service: FORGE.kind, key: id });

      const tellPage = Effect.fnUntraced(function* (
        { account, site, id }: MeantPage,
        { from = 0, comments: wantsComments = false }: { readonly from?: number; readonly comments?: boolean },
      ) {
        return yield* ask(
          account,
          Effect.gen(function* () {
            const [page, children, comments] = yield* Effect.all(
              [
                Confluence.readPage(id),
                Confluence.childrenOf(id),
                wantsComments
                  ? Effect.zipWith(Confluence.commentsBelow(id), Confluence.commentsWithin(id), (below, within) => [
                      ...below,
                      ...within,
                    ])
                  : Effect.undefined,
              ],
              { concurrency: 3 },
            );
            const names = yield* Confluence.namesOf([
              page.version.authorId,
              ...(comments ?? []).flatMap(({ said }) => said.map(({ version }) => version.authorId)),
            ]);
            const nameOf = (author: string | null | undefined) => names.get(author ?? "") ?? SOMEBODY;
            const text = adfToMarkdown(page.body.atlas_doc_format.value);
            const next = from + LONGEST;
            return {
              page: page.id,
              title: page.title,
              url: urlOf(site, page.links.webui),
              version: page.version.number,
              by: nameOf(page.version.authorId),
              updated: page.version.createdAt,
              text: text.slice(from, next),
              ...(next < text.length ? { next } : {}),
              children: children.map((child) => ({ page: child.id, title: child.title })),
              ...(comments === undefined
                ? {}
                : {
                    comments: comments.map((comment) => ({
                      comment: comment.id,
                      said: comment.said.map(({ version, body }) => ({
                        by: nameOf(version.authorId),
                        at: version.createdAt,
                        text: adfToMarkdown(body.atlas_doc_format.value),
                      })),
                    })),
                  }),
            } satisfies typeof ReadPage.Type;
          }),
        );
      });

      const change = Effect.fnUntraced(function* (
        { account, site, id }: MeantPage,
        {
          title,
          version,
          text,
          edits,
        }: {
          readonly title: string | undefined;
          readonly version: number;
          readonly text: string | undefined;
          readonly edits: ReadonlyArray<Edit>;
        },
      ) {
        const page = yield* ask(account, Confluence.readPage(id));
        if (page.version.number !== version) {
          return yield* refused(
            `The page is at version ${page.version.number} by now, and not at ${version}. Read it again, and change that.`,
          );
        }
        const now = page.body.atlas_doc_format.value;
        const next = text ?? (yield* edited(adfToMarkdown(now), edits));
        const document = changedAdf(now, yield* outgoing(account, next));
        return writtenAs(
          site,
          yield* ask(account, Confluence.updatePage(id, { title: title ?? page.title, document, version })),
        );
      });
      const create = Effect.fnUntraced(function* (
        { account, site, id }: MeantPage,
        { title, text }: { readonly title: string; readonly text: string },
      ) {
        const document = markdownToAdf(yield* outgoing(account, text));
        const parent = yield* ask(account, Confluence.readPage(id));
        return writtenAs(site, yield* ask(account, Confluence.createPage(parent, { title, document })));
      });

      return Layer.merge(
        Tools.add({
          set: "confluence",
          areUseful: areThere,
          instructions:
            "For pages in Confluence use the `confluence__` tools: Loft is signed in for them. `account` is one of Atlassian, where there are several.",
          tools: [
            PluginTool.make({
              name: "search",
              category: "read",
              description: "Finds pages in Confluence.",
              input: Schema.Struct({
                text: Schema.optionalKey(Schema.String.annotate({ description: "Words that are in the page" })),
                query: Schema.optionalKey(Schema.String.annotate({ description: "CQL, in place of `text`" })),
                ...As,
              }),
              output: Schema.Array(FoundPage),
              run: ({ text, query, account: name }) =>
                failing(
                  Effect.gen(function* () {
                    const cql = query ?? (text === undefined ? undefined : Confluence.cqlOf(text));
                    if (cql === undefined) {
                      return yield* refused("Say `text` or `query`");
                    }
                    const account = yield* one(name);
                    const found = yield* ask(account, Confluence.search(cql));
                    return found.map(({ id, title, url, lastModified = null, excerpt = "" }) => ({
                      page: id,
                      title,
                      url: urlOf(account.address, url),
                      updated: lastModified,
                      excerpt,
                    }));
                  }),
                ),
            }),
            PluginTool.make({
              name: "read",
              category: "read",
              description: "Reads a page, with the names of the pages below it.",
              input: Schema.Struct({
                ...Meant,
                comments: Schema.optionalKey(Schema.Boolean.annotate({ description: "Whether to read these too" })),
                from: Schema.optionalKey(Schema.Int.annotate({ description: "`next` of the answer before" })),
              }),
              output: ReadPage,
              run: ({ page, account, ...wanted }) =>
                failing(Effect.flatMap(meant(page, account), (at) => tellPage(at, wanted))),
            }),
            PluginTool.make({
              name: "write",
              category: "write",
              description:
                "Changes a page that you have read, by `edits` or with a whole new `text`, or makes a new one `under` another. What Markdown cannot show, such as macros, stays where the text around it does.",
              input: Schema.Struct({
                page: Schema.optionalKey(Meant.page),
                version: Schema.optionalKey(Schema.Int.annotate({ description: "Of the `page`, as you have read it" })),
                under: Schema.optionalKey(
                  Schema.NonEmptyString.annotate({
                    description: "For a new page: the address or number of its parent",
                  }),
                ),
                title: Schema.optionalKey(Schema.NonEmptyString),
                text: Schema.optionalKey(Text),
                edits: Schema.optionalKey(
                  Schema.Array(Schema.Struct({ old: Schema.NonEmptyString, new: Schema.String })).annotate({
                    description: "Each `old` is in the page once",
                  }),
                ),
                ...As,
              }),
              output: WrittenPage,
              run: ({ page, version, under, title, text, edits = [], account: name }) =>
                failing(
                  Effect.gen(function* () {
                    if (page !== undefined && under === undefined) {
                      return version === undefined || (text === undefined) === (edits.length === 0)
                        ? yield* refused("To change a page, say its `version`, and either `text` or `edits`")
                        : yield* change(yield* meant(page, name), { title, version, text, edits });
                    }
                    return under === undefined || page !== undefined || title === undefined || text === undefined
                      ? yield* refused("Say the `page` that is to change, or for a new one `under`, `title` and `text`")
                      : yield* create(yield* meant(under, name), { title, text });
                  }),
                ),
            }),
            PluginTool.make({
              name: "comment",
              category: "write",
              description: "Comments on a page.",
              input: Schema.Struct({
                ...Meant,
                text: Text,
                answers: Schema.optionalKey(Schema.String.annotate({ description: "The `comment` that it answers" })),
              }),
              output: Schema.Struct({ url: Schema.String }),
              run: ({ page, account: name, text, answers }) =>
                failing(
                  Effect.gen(function* () {
                    const { account, site, id } = yield* meant(page, name);
                    const document = markdownToAdf(yield* outgoing(account, text));
                    const said = yield* ask(
                      account,
                      Confluence.say(answers === undefined ? { pageId: id } : { parentCommentId: answers }, document),
                    );
                    return { url: urlOf(site, said.links.webui) };
                  }),
                ),
            }),
          ],
        }),
        Mentions.add({
          kind: PAGE,
          like: "confluence/read",
          read: (id) => {
            const page = pageOfId(id);
            return failing(
              page === undefined
                ? refused("This is no page of Confluence")
                : Effect.flatMap(spokenPage(addressOfPage(page)), (at) => tellPage(at, {})),
            ).pipe(Effect.map(({ value }) => ({ text: JsonText.of(value) })));
          },
        }),
      );
    }),
  );
