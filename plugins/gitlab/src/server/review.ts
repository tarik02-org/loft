import * as Approvals from "@distilled.cloud/gitlab/merge_request_approvals";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import * as Discussions from "@distilled.cloud/gitlab/discussions";
import * as Notes from "@distilled.cloud/gitlab/notes";
import * as Users from "@distilled.cloud/gitlab/users";
import type { ItemAt, Review, ReviewDone } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { CodeLines, CodePlace } from "@loft/plugin-coding/contract/Forge";
import { upTo } from "@loft/plugin-coding/contract/adapting";
import { withPlace } from "@loft/plugin-coding/contract/placeWords";
import { linesOfPatch } from "@loft/plugin-coding/contract/patchLines";
import type { PatchLine } from "@loft/plugin-coding/contract/patchLines";
import { answered } from "@loft/plugin-coding/contract/problem";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";

type Diff = MergeRequests.APIEntitiesDiff;

/** As it is written where the changes are not known: of several lines the last one. */
const lineAt = ({ last }: CodeLines) =>
  last.side === "old"
    ? { old_line: last.number }
    : { new_line: last.number, ...(last.before === null ? {} : { old_line: last.before }) };

/** One of several lines as GitLab knows it: by its number in both codes, also where nothing has changed near it. */
const inBoth = Effect.fnUntraced(function* (
  { side, number }: CodeLines["first"],
  { path, lines }: { readonly path: string; readonly lines: ReadonlyArray<PatchLine> },
) {
  const changed = lines.find((line) => line[side] === number);
  const above = lines.filter(({ next }) => next[side] < number);
  const moved = above.filter((line) => line.old === null).length - above.filter((line) => line.new === null).length;
  const at = changed?.next ?? {
    old: side === "old" ? number : number - moved,
    new: side === "new" ? number : number + moved,
  };
  const digest = yield* Digest.Digest;
  const file = yield* digest.digestHex(Digest.sha1, new TextEncoder().encode(path));

  return {
    line_code: `${file}_${at.old}_${at.new}`,
    type: changed?.old === null ? "new" : changed?.new === null ? "old" : undefined,
    old_line: changed?.old === null ? undefined : at.old,
    new_line: changed?.new === null ? undefined : at.new,
  };
}, Effect.provide(Digest.layerWebCrypto));

/** What a merge request changes, for the comments on it that are about several lines. */
export const diffsOf = ({ repository: id, number }: ItemAt) =>
  upTo(MergeRequests.getProjectMergeRequestDiffs.items({ id, merge_request_iid: number, per_page: 100 }));

const linesAt = Effect.fnUntraced(function* <E, R>(code: CodeLines, changes: Effect.Effect<ReadonlyArray<Diff>, E, R>) {
  const { path, first, last } = code;
  if (first.side === last.side && first.number === last.number) {
    return lineAt(code);
  }

  const { diff = "" } = (yield* changes).find(({ new_path }) => new_path === path) ?? {};
  const lines = linesOfPatch(diff) ?? [];
  if (lines.length === 0) {
    return lineAt(code);
  }

  const start = yield* inBoth(first, { path, lines });
  const end = yield* inBoth(last, { path, lines });
  const { old_line, new_line } = end;

  return { old_line, new_line, line_range: { start, end } };
});

/**
 * Begins a discussion about lines, about a place in a picture, or about a file. Before 16.4 GitLab has none about files, so
 * there it is named in a comment. In pictures it has places only as they are with the changes: in one as it was before,
 * words say where.
 */
export const discuss = Effect.fnUntraced(function* <E, R>(
  { repository: id, number }: ItemAt,
  { diff_refs: refs }: Pick<MergeRequests.APIEntitiesMergeRequest, "diff_refs">,
  { body, code }: { readonly body: string; readonly code: CodePlace },
  changes: Effect.Effect<ReadonlyArray<Diff>, E, R>,
) {
  const { base_sha = null, start_sha = null, head_sha = null } = refs ?? {};
  const { commit, path, from } = code;
  const inWords = code._tag === "Place" ? withPlace(code.place, body) : body;
  const isInPicture = code._tag === "Place" && code.place.side === "new";
  const where =
    code._tag === "Lines"
      ? {
          position_type: "text" as const,
          ...(yield* linesAt(code, commit === head_sha ? changes : Effect.succeed([]))),
        }
      : isInPicture
        ? {
            position_type: "image" as const,
            x: code.place.x,
            y: code.place.y,
            width: code.place.width,
            height: code.place.height,
          }
        : { position_type: "file" as const };
  const beginning = Discussions.createProjectMergeRequestDiscussion({
    id,
    noteable_id: number,
    body: isInPicture ? body : inWords,
    position: {
      base_sha,
      start_sha,
      head_sha: commit,
      old_path: from ?? path,
      new_path: path,
      ...where,
    },
  }).pipe(Effect.map(({ notes }) => notes?.[0]));
  return yield* code._tag === "Lines"
    ? beginning
    : Effect.catchTag(beginning, "BadRequest", (error) =>
        error.message.includes("position_type")
          ? Notes.createProjectMergeRequestNote({ id, noteable_id: number, body: `\`${path}\`:\n\n${inWords}` })
          : Effect.fail(error),
      );
});

/**
 * GitLab has no request for a review, so its parts go one after another, the approval first: that is what GitLab refuses.
 * Whatever is refused later is told, as the rest stays.
 */
export const review = Effect.fn("GitLab.review")(function* (at: ItemAt, { verdict, body, commit, comments }: Review) {
  if (verdict === "requestChanges") {
    return yield* new ForgeProblem({
      reason: { _tag: "Refused" },
      detail: "GitLab lets nobody ask for changes from outside. Say with `comment` what has to change.",
    });
  }
  const of = { id: at.repository, merge_request_iid: at.number };
  const read = yield* MergeRequests.getProjectMergeRequest(of);
  const changes = yield* Effect.cached(diffsOf(at));
  const ids: Array<string> = [];
  const refused: Array<string> = [];
  const notes: Array<number> = [];
  const left = { body: false, comments: Array<number>() };
  if (verdict === "approve") {
    yield* Approvals.createProjectMergeRequestApprove({ ...of, sha: commit });
    const { username } = yield* Users.getUser2({});
    ids.push(`approval:${username}`);
  }
  const say = <E extends { readonly _tag: string; readonly message: string }, R>(
    what: string,
    saying: Effect.Effect<{ readonly id?: number | undefined } | undefined, E, R>,
    onRefused: () => void,
  ) =>
    saying.pipe(
      answered("GitLab"),
      Effect.match({
        onSuccess: (note) => {
          notes.push(...(note?.id === undefined ? [] : [note.id]));
        },
        onFailure: ({ detail }) => {
          refused.push(`${what}: ${detail}`);
          onRefused();
        },
      }),
    );
  if (body !== "") {
    yield* say("text", Notes.createProjectMergeRequestNote({ id: at.repository, noteable_id: at.number, body }), () => {
      left.body = true;
    });
  }
  yield* Effect.forEach(
    comments,
    (one, index) =>
      say(
        `${one.code.path}${one.code._tag === "Lines" ? `:${one.code.last.number}` : ""}`,
        discuss(at, read, one, changes),
        () => {
          left.comments.push(index);
        },
      ),
    { discard: true },
  );
  ids.push(...notes.map(String));
  if (ids.length === 0) {
    // Nothing of it is there.
    return yield* new ForgeProblem({ reason: { _tag: "Refused" }, detail: refused.join(" ") });
  }
  const [first] = notes;
  const page = read.web_url ?? "";
  return {
    url: first === undefined ? page : `${page}#note_${first}`,
    ids,
    ...(refused.length === 0 ? {} : { refused, left }),
  } satisfies ReviewDone;
});
