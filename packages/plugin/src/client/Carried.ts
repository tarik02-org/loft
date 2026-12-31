import type { Mention } from "@loft/domain/Mention";

/** Something that is dragged into a message. */
export interface Carried {
  readonly mention: Mention;
  /** What a field that knows nothing of mentions gets. */
  readonly path: string;
}
