import type * as Discussions from "@distilled.cloud/gitlab/discussions";
import type * as MergeRequests from "@distilled.cloud/gitlab/merge_requests";
import type * as Projects from "@distilled.cloud/gitlab/projects";
import * as Users from "@distilled.cloud/gitlab/users";
import { PicturePlace } from "@loft/domain/LineComment";
import { shownAs } from "@loft/domain/mimeType";
import type { AddedAndRemoved, Found, IssueChange, Named } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem, isOver } from "@loft/plugin-coding/contract/Forge";
import type { Comment, Entry, Person, Pull, PullFile, PullState } from "@loft/plugin-coding/contract/Forge";
import { placeIn } from "@loft/plugin-coding/contract/placeWords";
import { LISTED, saidOf } from "@loft/plugin-coding/contract/adapting";
import type { Numbered, UnplacedFound } from "@loft/plugin-coding/contract/finding";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { find } from "./finding.ts";
import type { findAll } from "./found.ts";
import { time } from "./pipelines.ts";

export interface User {
  readonly id?: number | undefined;
  readonly username?: string | undefined;
  readonly name?: string | undefined;
  readonly avatar_url?: string | null | undefined;
}

export interface Note {
  readonly id?: number | undefined;
  readonly author?: User | undefined;
  readonly body?: string | undefined;
  readonly created_at?: string | undefined;
}

export interface Titled {
  readonly iid?: number | undefined;
  readonly web_url?: string | undefined;
  readonly title?: string | undefined;
  readonly author?: User | undefined;
  readonly labels?: ReadonlyArray<string> | undefined;
  readonly created_at?: string | undefined;
  readonly updated_at?: string | undefined;
}

/** The commits that changes are between. */
export interface Between {
  readonly before: string | undefined;
  readonly now: string | undefined;
}

/** GitLab says only of one whom it is asked for that they are a bot, but the tokens of projects and groups have names of a kind. */
const BOT = /^(?:project|group)_\d+_bot|^GitLab-Bot$|-bot$/i;

/** Where a comment on code is, which the client does not say. */
const Position = Schema.Struct({
  position_type: Schema.optional(Schema.NullOr(Schema.String)),
  new_path: Schema.optional(Schema.NullOr(Schema.String)),
  old_path: Schema.optional(Schema.NullOr(Schema.String)),
  new_line: Schema.optional(Schema.NullOr(Schema.Int)),
  old_line: Schema.optional(Schema.NullOr(Schema.Int)),
  head_sha: Schema.optional(Schema.NullOr(Schema.String)),
  x: Schema.optional(Schema.NullOr(Schema.Finite)),
  y: Schema.optional(Schema.NullOr(Schema.Finite)),
  width: Schema.optional(Schema.NullOr(Schema.Finite)),
  height: Schema.optional(Schema.NullOr(Schema.Finite)),
});
const decodePosition = Schema.decodeUnknownOption(Position);
const decodePlace = Schema.decodeUnknownOption(PicturePlace);

/** Nothing is no number of pixels. */
const whole = (pixels: number | null | undefined) => Math.round(pixels ?? -1);

/** A place in a picture: GitLab's own are in the one with the changes, which it may have between two pixels. */
const placeOf = ({ position_type: type, x, y, width, height }: typeof Position.Type, body: string) =>
  type === "image"
    ? Option.getOrUndefined(
        decodePlace({
          side: "new",
          x: whole(x),
          y: whole(y),
          width: whole(width),
          height: whole(height),
        }),
      )
    : type === "file"
      ? placeIn(body)
      : undefined;

const same = (one: string | undefined, other: string) => one?.toLowerCase() === other.toLowerCase();

export const personOf = ({ id, username = "", name, avatar_url: avatarUrl }: User): Person => ({
  login: username,
  name: name ?? null,
  avatarUrl: avatarUrl ?? null,
  isBot: BOT.test(username),
  ...(id === undefined ? {} : { known: { id: String(id) } }),
});

export const namedOf = ({
  id,
  username,
  name,
  bot,
}: User & { readonly bot?: boolean | undefined }): ReadonlyArray<Named> =>
  id === undefined ? [] : [{ id: String(id), handle: username, name, ...(bot === undefined ? {} : { isBot: bot }) }];

export const authorOf = (user: User | null | undefined): Person | null =>
  user === null || user === undefined ? null : personOf(user);

export const stateOf = (state: string | undefined, isDraft: boolean): PullState =>
  state === "merged" ? "merged" : state === "closed" ? "closed" : isDraft ? "draft" : "open";

export const titled = (item: Titled) => ({
  number: item.iid ?? 0,
  url: item.web_url ?? "",
  title: item.title ?? "",
  author: authorOf(item.author),
  labels: (item.labels ?? []).map((name) => ({ name, color: null })),
  createdAt: time(item.created_at),
  updatedAt: time(item.updated_at),
});

export const pullOf = (read: MergeRequests.APIEntitiesMergeRequestBasic | MergeRequests.APIEntitiesMergeRequest) => ({
  ...titled(read),
  state: stateOf(read.state, read.draft ?? false),
  head: read.source_branch ?? "",
  base: read.target_branch ?? "",
});

export const issueOf = (read: Projects.APIEntitiesIssue | Projects.APIEntitiesIssueDetails) => ({
  ...titled(read),
  state: read.state === "closed" ? ("closed" as const) : ("open" as const),
  assignees: (read.assignees ?? []).map(personOf),
});

export const foundOf = ({ kind, read }: Effect.Success<ReturnType<typeof findAll>>[number]): Found => ({
  ...titled(read),
  id: String(read.id),
  kind,
  repository: (read.references?.full ?? "").replace(/[#!]\d+$/, ""),
});

export const numberedOf = (
  item: Omit<Numbered, "kind"> & { readonly createdAt: number },
  kind: Numbered["kind"],
): Numbered => {
  const { url, title, author, labels, updatedAt, state } = item;
  return { kind, url, title, author, labels, updatedAt, state };
};

/** Several requests may have found the same one. */
export const listedFound = ({ found, unused, isAll }: Effect.Success<ReturnType<typeof find>>): UnplacedFound => {
  const all = [
    ...new Map(
      found.map((one) => {
        const { createdAt: _createdAt, ...item } = titled(one.read);
        const { repository } = foundOf(one);
        const state = stateOf(one.read.state, one.kind === "pull" && (one.read.draft ?? false));
        return [`${repository} ${item.number}`, { ...item, repository, state }] as const;
      }),
    ).values(),
  ].toSorted((one, other) => other.updatedAt - one.updatedAt);

  return { total: isAll ? all.length : null, isPartial: false, unused, items: all.slice(0, LISTED) };
};

export const mergingOf = (
  { has_conflicts: hasConflicts, detailed_merge_status: status = "" }: MergeRequests.APIEntitiesMergeRequest,
  state: PullState,
): Pull["merging"] => {
  if (isOver(state) || ["", "unchecked", "checking", "preparing", "approvals_syncing"].includes(status)) {
    return "unknown";
  }

  return hasConflicts === true || status === "conflict" ? "conflicts" : status === "mergeable" ? "possible" : "blocked";
};

export const commentOf = (note: Note, page: string): Comment => ({
  id: String(note.id),
  author: authorOf(note.author),
  body: note.body ?? "",
  at: time(note.created_at),
  url: `${page}#note_${note.id}`,
});

export const entriesOf = (
  discussion: Discussions.APIEntitiesDiscussion,
  { page, commit }: { readonly page: string; readonly commit: string },
): ReadonlyArray<Entry> => {
  // GitLab writes down as notes too what happened: who pushed, who changed a label.
  const notes = (discussion.notes ?? []).filter(({ system = false }) => !system);
  const comments = notes.map((note) => commentOf(note, page));
  const position = Option.getOrUndefined(decodePosition(notes[0]?.position));

  if (position === undefined) {
    return saidOf(comments);
  }

  const type = position.position_type;
  const isOnFile = type === "file" || type === "image";
  const path = position.new_path ?? position.old_path ?? "";
  const place = shownAs(path) === "picture" ? placeOf(position, comments[0]?.body ?? "") : undefined;

  return [
    {
      _tag: "Discussion",
      id: discussion.id ?? "",
      path,
      line: position.new_line ?? position.old_line ?? null,
      side:
        place?.side ?? ((position.new_line ?? null) === null && (position.old_line ?? null) !== null ? "old" : "new"),
      ...(isOnFile ? { isOnFile } : {}),
      ...(place === undefined ? {} : { place }),
      isResolved:
        notes.some(({ resolvable = false }) => resolvable) && notes.every(({ resolved }) => resolved !== false),
      isOutdated: type !== "file" && position.head_sha !== commit,
      comments,
    },
  ];
};

export const fileOf = (diff: MergeRequests.APIEntitiesDiff, { before, now }: Between): PullFile => {
  const commit = diff.deleted_file === true ? before : now;
  const { diff: patch = "", old_path: from = null, new_path: path = "" } = diff;
  const isLeftOut = diff.too_large === true || diff.collapsed === true;
  const lines = (sign: string) => patch.split("\n").filter((line) => line.startsWith(sign)).length;

  return {
    path,
    from: diff.renamed_file === true ? from : null,
    kind:
      diff.new_file === true
        ? "Added"
        : diff.deleted_file === true
          ? "Deleted"
          : diff.renamed_file === true
            ? "Renamed"
            : "Modified",
    added: isLeftOut ? null : lines("+"),
    removed: isLeftOut ? null : lines("-"),
    patch: patch === "" ? null : patch,
    ...(commit === undefined ? {} : { commit }),
    ...(before === undefined ? {} : { before }),
    ...(diff.generated_file === true ? { folds: "generated" } : {}),
  };
};

export const seenOf = ({
  title = "",
  description,
  sha,
}: Pick<MergeRequests.APIEntitiesMergeRequest, "title" | "description" | "sha">) => ({
  title,
  body: description ?? "",
  commit: sha ?? undefined,
});

/** GitLab takes only all of them at once, by their IDs. */
export const idsWith = Effect.fnUntraced(function* (before: ReadonlyArray<User>, { add, remove }: AddedAndRemoved) {
  const added = yield* Effect.forEach(
    add.filter((name) => !before.some(({ username }) => same(username, name))),
    Effect.fnUntraced(function* (name) {
      const [found] = yield* Users.getUsers({ username: name });
      return (
        found?.id ??
        (yield* new ForgeProblem({ reason: { _tag: "Refused" }, detail: `GitLab has nobody called ${name}.` }))
      );
    }),
    { concurrency: 4 },
  );
  const left = before.flatMap(({ id, username }) =>
    id === undefined || remove.some((name) => same(username, name)) ? [] : [id],
  );
  const ids = [...left, ...added];

  // So it is told that there is to be nobody.
  return ids.length === 0 ? [0] : ids;
});

/** Without a paid plan it has one of each, and says nothing of the others. */
export const mustHave = (wanted: AddedAndRemoved | undefined, now: ReadonlyArray<User> | undefined, as: string) => {
  const left = (wanted?.add ?? []).filter((name) => !(now ?? []).some(({ username }) => same(username, name)));

  return left.length === 0
    ? Effect.void
    : Effect.fail(
        new ForgeProblem({
          reason: { _tag: "Refused" },
          detail: `GitLab changed all but this: it did not take ${left.join(", ")} as ${as}. Without a paid plan it has only one.`,
        }),
      );
};

export const changeOf = ({ body, state, labels }: IssueChange) => ({
  ...(body === undefined ? {} : { description: body }),
  ...(state === undefined ? {} : { state_event: state === "open" ? "reopen" : "close" }),
  ...(labels === undefined || labels.add.length === 0 ? {} : { add_labels: [...labels.add] }),
  ...(labels === undefined || labels.remove.length === 0 ? {} : { remove_labels: [...labels.remove] }),
});
