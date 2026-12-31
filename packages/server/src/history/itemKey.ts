import type { BranchId } from "@loft/domain/Thread";

/** An item by where it was written, as a key among others. */
export const itemKey = ({ branchId, position }: { readonly branchId: BranchId; readonly position: number }): string =>
  `${branchId} ${position}`;
