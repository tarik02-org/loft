type Stream = "stdout" | "stderr";

let keep: ((text: string) => void) | undefined;

/** From now on all that is written is given to this, too. */
export const keepBy = (by: (text: string) => void): void => {
  keep = by;
};

/** What the launcher and its servers say. */
export const write = (text: string, to: Stream = "stdout"): void => {
  process[to].write(text);
  keep?.(text);
};
