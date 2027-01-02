import { commentedWith, placeLabel } from "@loft/domain/LineComment";
import type { PicturePlace } from "@loft/domain/LineComment";
import { withPlainMentions } from "@loft/domain/Mention";
import type { Loaded } from "@loft/domain/changes";
import { linesIn } from "@loft/plugin/client/lineComments";
import type { DraftLineComment } from "@loft/plugin/client/lineComments";
import { changeDraft, useDraft, usePlaceStore } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";

import type { ReviewSent } from "../CodingRpcs.ts";
import { codePlaceOf } from "../contract/codePlace.ts";
import { Verdict } from "../contract/Forge.ts";
import type { ItemRef, Pull, PullFile } from "../contract/Forge.ts";

/** A comment on lines, or on a file, that goes with the review, once that is sent. */
const Pending = commentedWith({
  key: Schema.String,
  comment: Schema.String,
  /** The one whose lines these are. */
  commit: Schema.String,
  /** What the file was called. */
  from: Schema.NullOr(Schema.String),
  /** Of one on a place: by which it is known whether the picture is still the same. */
  picture: Schema.optionalKey(Schema.String),
});
export type Pending = typeof Pending.Type;
export const ReviewDraft = Schema.Struct({
  verdict: Verdict,
  body: Schema.String,
  comments: Schema.Array(Pending),
});
export type ReviewDraft = typeof ReviewDraft.Type;
const EMPTY: ReviewDraft = { verdict: "comment", body: "", comments: [] };

/** A review that is only written yet. It is kept until it is sent. */
export function useReviewDraft(ref: ItemRef) {
  const name = `review ${JSON.stringify(ref)}`;
  const store = usePlaceStore();
  const [review = EMPTY] = useDraft(name, ReviewDraft);
  const change = (to: (review: ReviewDraft) => ReviewDraft) => {
    changeDraft(store, name, ReviewDraft, (latest = EMPTY) => {
      const next = to(latest);
      return next.comments.length === 0 && next.body === "" && next.verdict === EMPTY.verdict ? undefined : next;
    });
  };
  return {
    name,
    review,
    choose: (verdict: Verdict) => {
      change((now) => ({ ...now, verdict }));
    },
    write: (to: (text: string) => string) => {
      change((now) => ({ ...now, body: to(now.body) }));
    },
    add: (one: DraftLineComment, about: Pick<Pending, "commit" | "from" | "picture">) => {
      const comment = withPlainMentions(one.comment).trim();
      change((now) => ({ ...now, comments: [...now.comments, { ...one, comment, ...about }] }));
    },
    say: (key: string, comment: string) => {
      change((now) => ({
        ...now,
        comments: now.comments.map((one) => (one.key === key ? { ...one, comment } : one)),
      }));
    },
    remove: (key: string) => {
      change((now) => ({ ...now, comments: now.comments.filter((one) => one.key !== key) }));
    },
    /**
     * Takes away what was sent, but for what the host did not take, and what was written since. `keys` are those of the
     * comments that were sent with their lines.
     */
    sent: (sent: ReviewDraft, { left }: ReviewSent, keys: ReadonlyArray<string>) => {
      const stays = new Set(left.comments.map((index) => keys[index]));
      // Those without lines went into the text.
      const isLeft = (key: string) => (keys.includes(key) ? stays.has(key) : left.body);
      const gone = new Map(sent.comments.flatMap(({ key, comment }) => (isLeft(key) ? [] : [[key, comment]])));
      change((now) => ({
        verdict: "comment",
        body: left.body || now.body !== sent.body ? now.body : "",
        comments: now.comments.filter(({ key, comment }) => gone.get(key) !== comment),
      }));
    },
  };
}

/** By which it is known what is in a picture before or after its changes, if the host says it. */
export const pictureIn = (file: PullFile | undefined, side: PicturePlace["side"]): string | undefined =>
  side === "old" && file?.kind !== "Deleted" ? file?.before : file?.blob;

export interface Placed {
  /** With the lines that they are on now, if they are on lines. */
  readonly placed: ReadonlyArray<Pending>;
  /** Those whose lines, file or picture are not in the changes any more. */
  readonly gone: ReadonlyArray<Pending>;
}
/** Where comments are in the changes up to a commit. Those written for another one are looked for by what the lines say. */
export function placedIn(
  comments: ReadonlyArray<Pending>,
  commit: string,
  loaded: ReadonlyMap<string, Loaded>,
  files: ReadonlyArray<PullFile> = [],
): Placed {
  const placed: Array<Pending> = [];
  const gone: Array<Pending> = [];
  const isSame = ({ path, picture }: Pending, { side }: PicturePlace) =>
    picture !== undefined &&
    picture ===
      pictureIn(
        files.find((file) => file.path === path),
        side,
      );
  for (const one of comments) {
    const file = loaded.get(one.path);
    if (
      one.commit === commit ||
      (one._tag === "File" && file !== undefined) ||
      (one._tag === "Place" && isSame(one, one.place))
    ) {
      placed.push({ ...one, commit });
      continue;
    }
    const now = one._tag !== "Lines" || file === undefined ? undefined : linesIn(file, one);
    if (now === undefined) {
      gone.push(one);
    } else {
      placed.push({ ...one, ...now, commit });
    }
  }
  return { placed, gone };
}

const quoted = (one: Pending) =>
  one._tag === "Place"
    ? `\`${one.path}\` at ${placeLabel(one.place)}: ${one.comment}`
    : `\`${one.path}${one._tag === "File" ? "" : `:${one.last.number}`}\`: ${one.comment}`;

/** What is sent of it. What has no lines any more goes into the text. */
export const toSend = (
  { ref, commit }: Pick<Pull, "ref" | "commit">,
  { verdict, body }: ReviewDraft,
  { placed, gone }: Placed,
) => ({
  ref,
  commit,
  verdict,
  body: [body.trim(), ...gone.map(quoted)].filter((text) => text !== "").join("\n\n"),
  comments: placed.map((one) => ({ body: one.comment, code: codePlaceOf(one, { commit, from: one.from }) })),
});
