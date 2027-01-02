import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { Threads } from "@loft/plugin/server/Threads";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Struct from "effect/Struct";

import { LinkId } from "../Link.ts";
import { Accounts } from "../contract/Accounts.ts";
import { isOver, itemKey } from "../contract/Forge.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { LinkStore } from "./LinkStore.ts";
import type { Meant, StoredLink } from "./LinkStore.ts";

interface Row extends StoredLink {
  readonly isHidden: boolean;
  readonly watchedAt: number;
  readonly stirredAt: number;
  readonly heardUntil: number | null;
}

const isOpen = ({ glance }: StoredLink) => glance === null || !isOver(glance.state);

/**
 * `LinkStore` in memory. All rows are of this version, and nobody else writes them: what the database makes of others is
 * only in `linkStoreLive.test.ts`.
 */
export const LinkStoreTest = Layer.effect(
  LinkStore,
  Effect.gen(function* () {
    const accounts = yield* Accounts;
    const threads = yield* Threads;
    const rows = new Map<LinkId, Row>();

    const addressOf = ({ accountId }: ItemRef) =>
      Effect.map(accounts.list, (all) => all.find(({ id }) => id === accountId)?.address);
    const projectOf = (id: ThreadId) =>
      threads.get(id).pipe(
        Effect.map(({ projectId }) => projectId),
        Effect.catchTag("NotFound", () => Effect.undefined),
      );
    const ofProject = (id: ProjectId) =>
      Effect.filter([...rows.values()], ({ threadId }) => Effect.map(projectOf(threadId), (project) => project === id));
    /** Is the same, whichever account sees it. */
    const isMeant = Effect.fnUntraced(function* ({ threadId, ref }: Meant) {
      const key = ref === undefined ? undefined : itemKey(yield* addressOf(ref), ref);
      return (row: Row) =>
        (threadId === undefined || row.threadId === threadId) &&
        (key === undefined || itemKey(row.address, row.ref) === key);
    });
    const change = (isIt: (row: Row) => boolean, changed: (row: Row) => Partial<Row>) => {
      for (const row of [...rows.values()].filter(isIt)) {
        rows.set(row.id, { ...row, ...changed(row) });
      }
    };
    const shown = (all: Iterable<Row>): ReadonlyArray<StoredLink> => [...all].filter(({ isHidden }) => !isHidden);

    return LinkStore.of({
      all: Effect.sync(() => [...rows.values()]),
      list: (of) =>
        of === undefined
          ? Effect.sync(() => shown(rows.values()))
          : Effect.map(isMeant(of), (isIt) => shown([...rows.values()].filter(isIt))),
      around: (id, { started, spoken }) =>
        Effect.sync(() => {
          const keys = new Set(spoken.map(({ address, ...ref }) => itemKey(address, ref)));
          return shown(rows.values()).filter(
            ({ threadId, isOwn, address, ref }) =>
              threadId === id || (isOwn && started.includes(threadId)) || keys.has(itemKey(address, ref)),
          );
        }),
      watched: (wanted, scripts = []) =>
        Effect.sync(() =>
          shown(rows.values()).flatMap(({ id, threadId, ref, isWatched, passive }) =>
            (isWatched || scripts.includes(id)) && (wanted === undefined || wanted.includes(threadId))
              ? [{ id, threadId, ref, passive, since: rows.get(id)?.watchedAt ?? 0 }]
              : [],
          ),
        ),
      threads: Effect.sync(() => [
        ...new Set(
          shown([...rows.values()].filter((row) => row.isWatched || isOpen(row))).map(({ threadId }) => threadId),
        ),
      ]),
      ofProject: (id) => Effect.map(ofProject(id), shown),
      pulls: Effect.map(
        Effect.suspend(() =>
          Effect.forEach(
            [...rows.values()].filter(({ ref, isHidden }) => ref.kind === "pull" && !isHidden),
            ({ threadId, ref, address, glance, seen, isOwn, endedAt }) =>
              Effect.map(projectOf(threadId), (projectId) =>
                projectId === undefined
                  ? []
                  : [
                      {
                        projectId,
                        threadId,
                        ref,
                        address,
                        state: glance?.state ?? null,
                        commit: seen?.commit ?? null,
                        isOwn,
                        endedAt,
                      },
                    ],
              ),
          ),
        ),
        (all) => all.flat(),
      ),
      withAccount: (ref) =>
        Effect.map(isMeant({ ref }), (isIt) =>
          shown([...rows.values()].filter((row) => isIt(row) && row.ref.accountId === ref.accountId)),
        ),
      due: ({
        at,
        isShown,
        scripts = [],
        resting,
        putAway,
        pace: { watched, heard, confirmed, shown: others, quiet },
      }) =>
        Effect.sync(() => {
          return shown(
            [...rows.values()].filter((row) => {
              const { lookedAt, stirredAt, seen } = row;
              const by = putAway.get(row.threadId);
              const isWaited = (row.isWatched || scripts.includes(row.id)) && by === undefined;
              const isSeen = by !== "project" || lookedAt === null || lookedAt < stirredAt;
              const rarely =
                seen?.isRunning === true
                  ? undefined
                  : quiet.find(({ after }) => stirredAt < at - Duration.toMillis(after));
              const isHeard = isWaited && (row.heardUntil ?? 0) > at && row.problem === null;
              const isUnconfirmed = seen?.isPassing === true && seen.checked !== "passing";
              const pace = isHeard
                ? Duration.toMillis(isUnconfirmed ? confirmed : heard)
                : Math.max(Duration.toMillis(isWaited ? watched : others), Duration.toMillis(rarely?.every ?? 0));
              return (
                (isWaited || (isOpen(row) && isShown && isSeen)) &&
                !resting.includes(row.ref.accountId) &&
                (lookedAt === null || lookedAt < at - pace)
              );
            }),
          );
        }),
      isKnown: Effect.fnUntraced(function* (id, ref) {
        return (yield* ofProject(id)).some(yield* isMeant({ ref }));
      }),
      issuesOf: (id) =>
        Effect.map(
          ofProject(id),
          (all) => new Set(all.flatMap(({ ref }) => (ref.kind === "issue" ? [`${ref.repository}-${ref.number}`] : []))),
        ),

      add: Effect.fnUntraced(function* (threadId, ref, by) {
        const address = yield* addressOf(ref);
        if (address === undefined) {
          return;
        }
        const now = yield* Clock.currentTimeMillis;
        const isIt = yield* isMeant({ threadId, ref });
        if ([...rows.values()].some(isIt)) {
          change(isIt, (row) => ({ isOwn: by !== "watch" || (row.isOwn && !row.isHidden) }));
          change(
            (row) => isIt(row) && row.isHidden && by !== "branch",
            (row) => ({ isHidden: false, ref: { ...row.ref, accountId: ref.accountId } }),
          );
          return;
        }
        const id = LinkId.make(crypto.randomUUID());
        rows.set(id, {
          id,
          threadId,
          ref,
          by: by === "watch" ? "agent" : by,
          isOwn: by !== "watch",
          endedAt: null,
          address,
          note: null,
          passive: false,
          on: null,
          isWatched: false,
          glance: null,
          seen: null,
          mark: null,
          problem: null,
          isHidden: false,
          watchedAt: now,
          lookedAt: null,
          stirredAt: now,
          heardUntil: null,
        });
      }),
      see: (id, { glance, seen, mark, isOver: hasEnded, at, endedAt = at }) =>
        Effect.sync(() => {
          if (JsonText.of([glance, seen]).includes(String.raw`\u0000`)) {
            throw new Error("PostgreSQL has no text with a zero in it");
          }
          change(
            (row) => row.id === id,
            (row) => ({
              glance,
              seen,
              mark,
              problem: null,
              lookedAt: at,
              isWatched: row.isWatched && !hasEnded,
              endedAt: !hasEnded ? null : row.glance !== null && isOpen(row) ? endedAt : row.endedAt,
              stirredAt: Equal.equals([row.glance, row.seen], [glance, seen]) ? row.stirredAt : at,
            }),
          );
        }),
      glimpse: (id, { glance, isOver: hasEnded, at }) =>
        Effect.sync(() => {
          change(
            (row) => row.id === id,
            (row) => ({
              glance,
              problem: null,
              lookedAt: at,
              endedAt: !hasEnded ? null : row.glance !== null && isOpen(row) ? at : row.endedAt,
            }),
          );
        }),
      hear: Effect.fnUntraced(function* (refs, heardUntil) {
        for (const ref of refs) {
          const isIt = yield* isMeant({ ref });
          change(
            (row) => isIt(row) && row.ref.accountId === ref.accountId,
            () => ({ heardUntil }),
          );
        }
      }),
      heard: (id, at) =>
        Effect.sync(() => {
          const pulls = new Map<string, boolean>();
          for (const { ref, isWatched, isHidden, heardUntil } of rows.values()) {
            if (ref.accountId === id && ref.kind === "pull" && isWatched && !isHidden) {
              const key = itemKey(undefined, ref);
              pulls.set(key, pulls.get(key) === true || (heardUntil ?? 0) > at);
            }
          }
          return { watching: pulls.size, streams: [...pulls.values()].filter(Boolean).length };
        }),
      still: Effect.fnUntraced(function* (ref, lookedAt) {
        const isIt = yield* isMeant({ ref });
        change(
          (row) => isIt(row) && row.ref.accountId === ref.accountId,
          () => ({ lookedAt }),
        );
      }),
      fail: Effect.fnUntraced(function* (ref, problem, lookedAt) {
        const isIt = yield* isMeant({ ref });
        change(
          (row) => isIt(row) && row.ref.accountId === ref.accountId,
          () => ({ problem, lookedAt }),
        );
      }),
      pass: (id, problem, lookedAt) =>
        Effect.sync(() => {
          change(
            (row) => row.id === id,
            () => ({ problem, lookedAt }),
          );
        }),
      rest: (id, problem) =>
        Effect.sync(() => {
          change(
            (row) => row.ref.accountId === id && isOpen(row),
            () => ({ problem }),
          );
        }),
      stir: Effect.fnUntraced(function* (of, stirredAt) {
        const isIt = "id" in of ? ({ id }: Row) => id === of.id : yield* isMeant(of);
        change(isIt, () => ({ stirredAt }));
      }),
      note: Effect.fnUntraced(function* (of, done) {
        change(yield* isMeant(of), ({ seen }) => (seen === null ? {} : { seen: { ...seen, ...done }, mark: null }));
      }),
      noteComment: Effect.fnUntraced(function* (ref, commentId) {
        change(yield* isMeant({ ref }), ({ seen }) =>
          seen === null ? {} : { seen: { ...seen, comments: [...seen.comments, commentId] }, mark: null },
        );
      }),
      forgetSeen: Effect.fnUntraced(function* (of) {
        change(yield* isMeant(of), () => ({ glance: null, seen: null, mark: null }));
      }),
      hide: (id) =>
        Effect.sync(() => {
          change(
            (row) => row.id === id,
            ({ seen }) => ({
              isHidden: true,
              isWatched: false,
              seen: seen === null ? null : Struct.omit(seen, ["passive"]),
            }),
          );
        }),
      watch: Effect.fnUntraced(function* (id, isWatched, note, on, passive = false) {
        const now = yield* Clock.currentTimeMillis;
        change(
          (row) => row.id === id,
          (row) => ({
            isWatched: isWatched && isOpen(row),
            note: note ?? null,
            passive,
            on: on ?? null,
            watchedAt: now,
          }),
        );
      }),
    });
  }),
);
