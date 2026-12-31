import { BranchId } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";

import type { OwnBranch, Step } from "./BranchStore.ts";

/**
 * Which messages that a thread shows were edited, and the branches that show each version. An edit leaves a branch before
 * the message, so all that leave it at one place are versions of one message, and so is what goes on there without
 * leaving.
 */
export function versionsOf(branches: ReadonlyArray<OwnBranch>, steps: ReadonlyArray<Step>): Thread.ThreadVersions {
  // Where several show a version, it is the one that was shown last.
  const lastShown = branches.toSorted((one, other) => one.rank - other.rank);
  const stepsOf = Map.groupBy(steps, ({ from }) => from);
  const current = branches.find(({ isCurrent }) => isCurrent)?.id ?? BranchId.make("");
  /** Which version a branch shows: that of one that left at the place, or the first one; nothing if neither. */
  const versionIn = (branch: BranchId, after: number, edits: ReadonlySet<BranchId>, saidOn: BranchId | null) => {
    const way = stepsOf.get(branch) ?? [];
    const edit = way.find(({ through, upper }) => edits.has(through) && (upper === null || upper > after));
    if (edit !== undefined) {
      return edit.through;
    }
    const isThere = way.some(({ through, upper }) => through === saidOn && (upper === null || upper >= after));
    return after === 0 || isThere ? "first" : undefined;
  };
  const edited = Map.groupBy(
    branches.flatMap(({ after, ...branch }) => (after === null ? [] : [{ ...branch, after }])),
    ({ after }) => after,
  );
  const places = [...edited].flatMap(([after, made]): ReadonlyArray<Thread.Versions> => {
    const edits = new Set(made.map((branch) => branch.id));
    const isOfSummary = made.some(({ leftSummary }) => leftSummary);
    // Those that go on from the whole and have nothing yet are all the same.
    const empty = new Set<BranchId | "first">(
      isOfSummary ? made.flatMap(({ id, isEmpty }) => (isEmpty ? [id] : [])) : [],
    );
    const saidOn = made[0]?.saidOn ?? null;
    const inCurrent = versionIn(current, after, edits, saidOn);
    if (inCurrent === undefined) {
      return [];
    }
    const oneEmpty = lastShown.find(({ id }) => empty.has(id));
    const all = ["first" as const, ...edits].flatMap((version) => {
      const branch = lastShown.find((one) => versionIn(one.id, after, edits, saidOn) === version);
      return branch === undefined || (empty.has(version) && version !== oneEmpty?.id)
        ? []
        : [{ version, branchId: branch.id }];
    });
    return [
      {
        after,
        shown: all.findIndex(({ version }) => version === inCurrent),
        branchIds: all.map(({ branchId }) => branchId),
        ...(isOfSummary ? { isOfSummary: true as const } : {}),
        ...(oneEmpty !== undefined && all.length === 2 ? { isWholeEmpty: true as const } : {}),
      },
    ];
  });
  return { branchId: current, places: places.toSorted((one, other) => one.after - other.after) };
}
