import { mentionsIn, renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";

import type { Carried } from "../client/Carried.ts";

// What rows of a tree are in a message, while they are dragged there. It is in the drag itself, as links of Loft, so it
// can come from another window too, and what comes from elsewhere is read as strictly as a text.

const CARRIED = "application/x-loft-mentions";

export function carry(transfer: DataTransfer, all: ReadonlyArray<Carried>): void {
  transfer.effectAllowed = "copy";
  transfer.setData(CARRIED, all.map(({ mention }) => renderMention(mention)).join(" "));
  transfer.setData("text/plain", all.map(({ path }) => path).join("\n"));
}

/** For a row that stands for one thing, by `onCarry` of `GlanceRow` or `useCarriedRow`. */
export const carrying =
  (mention: Mention) =>
  (transfer: DataTransfer): void => {
    carry(transfer, [{ mention, path: mention.label }]);
  };

/** What it is can be read only once it is let go of. */
export const isCarrying = (transfer: DataTransfer | null): boolean => transfer?.types.includes(CARRIED) === true;
export const carriedIn = (transfer: DataTransfer): ReadonlyArray<Mention> => mentionsIn(transfer.getData(CARRIED));
