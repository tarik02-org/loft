import { PicturePlace } from "@loft/domain/LineComment";
import { makeItemKind } from "@loft/plugin/ItemKind";
import * as Schema from "effect/Schema";

import { ItemRef, PullState, Status } from "./contract/Forge.ts";

const NewComment = Schema.Struct({
  by: Schema.String,
  /** What a reviewer says of the whole. */
  review: Schema.optionalKey(Schema.String),
  file: Schema.optionalKey(Schema.String),
  /** Not there for one on the file as a whole. */
  line: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  place: Schema.optionalKey(PicturePlace),
  text: Schema.String,
});

/** What is not as it was at the last look. */
export const News = Schema.Struct({
  /** In a few words each: `checks failing`, `2 new comments`. */
  happened: Schema.Array(Schema.String),
  title: Schema.String,
  state: PullState,
  failed: Schema.optionalKey(Schema.Array(Schema.Struct({ check: Schema.String, name: Schema.String }))),
  /** The last ones. */
  comments: Schema.optionalKey(Schema.Array(NewComment)),
});
export type News = typeof News.Type;

/** What a thread is told of a pull request or an issue. */
const Notice = Schema.Struct({
  ref: ItemRef,
  /** As people write it: `acme/app#12`. */
  name: Schema.String,
  url: Schema.String,
  status: Schema.optionalKey(Status),
  /** What the agent wanted to do then. */
  note: Schema.NullOr(Schema.String),
  news: News,
});
export type Notice = typeof Notice.Type;

export const summaryOf = ({ happened }: Pick<News, "happened">): string => happened.join(", ");

const COMMENTS = /^(?:a|(?<count>\d+)) new comments?$/;
const ofChecks = (what: string) => what.startsWith("checks ");

/** What happened one after the other, in as few words: comments are counted together, and of checks the last counts. */
function happenedIn(happened: ReadonlyArray<string>): ReadonlyArray<string> {
  const comments = happened.flatMap((what) => {
    const found = COMMENTS.exec(what);
    return found === null ? [] : [Number(found.groups?.["count"] ?? 1)];
  });
  const count = comments.reduce((sum, one) => sum + one, 0);
  const checks = happened.findLast(ofChecks);
  return [
    ...new Set(happened.filter((what) => !COMMENTS.test(what) && (!ofChecks(what) || what === checks))),
    ...(count === 0 ? [] : [commentsInWords(count)]),
  ];
}
export const commentsInWords = (count: number): string => (count === 1 ? "a new comment" : `${count} new comments`);

export const NOTICE = makeItemKind({
  plugin: "coding",
  name: "notice",
  version: 1,
  data: Notice,
  // In the order in which its row has them.
  text: ({ name, note, news }) =>
    [
      `${name} ${news.title}`,
      summaryOf(news),
      ...(note === null ? [] : [note]),
      ...(news.failed ?? []).map((check) => check.name),
      ...(news.comments ?? []).flatMap(({ by, text }) => [by, text]),
    ].join("\n"),
  news: {
    about: ({ url }) => url,
    together: (before, after) => ({
      ...after,
      news: { ...after.news, happened: happenedIn([...before.news.happened, ...after.news.happened]) },
    }),
    since: (before, after) => (after.note === before.note ? { ...after, note: null } : after),
  },
});
