import type { Model } from "@loft/domain/Model";
import { ANY_MODEL, whichOf } from "@loft/domain/Restriction";
import type { Which } from "@loft/domain/Restriction";

import { MakerMark } from "@loft/ui/MakerMark";

interface WhichMarkProps {
  readonly which: Which;
  readonly models: ReadonlyArray<Model>;
}

/** Whose the models are that a word is for; nothing for all of them, or for one that nobody offers now. */
export function WhichMark({ which, models }: WhichMarkProps) {
  if (which === ANY_MODEL) {
    return null;
  }
  const vendor = which.includes("/") ? models.find((one) => one.id === which || whichOf(one) === which)?.vendor : which;
  return vendor !== undefined && <MakerMark vendor={vendor} />;
}
