import * as Approvals from "@distilled.cloud/gitlab/merge_request_approvals";
import * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import * as Discussions from "@distilled.cloud/gitlab/discussions";
import * as Notes from "@distilled.cloud/gitlab/notes";
import * as Users from "@distilled.cloud/gitlab/users";
import type { ItemAt, Review, ReviewDone } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import type { CodePlace } from "@loft/plugin-coding/contract/Forge";
import { answered } from "@loft/plugin-coding/contract/problem";
import * as Effect from "effect/Effect";

/** Begins a discussion about lines. Of several it is at the last one, as GitLab has it too. */
export const discuss = Effect.fnUntraced(function* (
  { repository: id, number }: ItemAt,
  { diff_refs: refs }: Pick<MergeRequests.APIEntitiesMergeRequest, "diff_refs">,
  { body, code: { commit, path, from, last } }: { readonly body: string; readonly code: CodePlace },
) {
  const { base_sha = null, start_sha = null } = refs ?? {};
  const discussion = yield* Discussions.createProjectMergeRequestDiscussion({
    id,
    noteable_id: number,
    body,
    position: {
      position_type: "text",
      base_sha,
      start_sha,
      head_sha: commit,
      old_path: from ?? path,
      new_path: path,
      ...(last.side === "old"
        ? { old_line: last.number }
        : { new_line: last.number, ...(last.before === null ? {} : { old_line: last.before }) }),
    },
  });
  return discussion.notes?.[0];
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
      say(`${one.code.path}:${one.code.last.number}`, discuss(at, read, one), () => {
        left.comments.push(index);
      }),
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
