import type { Item } from "./Thread.ts";

export interface Summed {
  /** The last that it stands for. */
  readonly position: number;
  readonly text: string;
}

export interface Since {
  /** Nothing if none was made. */
  readonly summary: Summed | undefined;
  /** What it does not stand for, oldest first, without any summary. */
  readonly items: ReadonlyArray<Item>;
}

/**
 * What there is of a conversation beside its last summary: all that came after it, and what the engine that made it kept
 * as it was. Whoever begins only after the summary loses that.
 */
export function sinceSummary(items: ReadonlyArray<Item>): Since {
  const at = items.findLastIndex(({ content }) => content._tag === "Compaction");
  const made = items[at];
  if (made?.content._tag !== "Compaction") {
    return { summary: undefined, items };
  }
  const { summary: text, keepsFrom = made.position } = made.content;
  return {
    summary: { position: keepsFrom - 1, text },
    items: items.filter(({ position, content }) => position >= keepsFrom && content._tag !== "Compaction"),
  };
}
