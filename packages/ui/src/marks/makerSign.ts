/** A sign for a name that has no mark: two letters, and a color out of the name, so that it is the same everywhere. */
export interface Sign {
  readonly letters: string;
  /** In degrees. */
  readonly hue: number;
}

const FULL_TURN = 360;

/** `Arcee AI` is `AA`, `Upstage` is `UP`. */
const lettersOf = (name: string): string => {
  const words = name.match(/[\p{L}\p{N}]+/gu) ?? [];
  const [first = "?", second] = words;
  return (second === undefined ? first.slice(0, 2) : `${first.slice(0, 1)}${second.slice(0, 1)}`).toUpperCase();
};

export const signOf = (name: string): Sign => {
  let mixed = 7;
  for (const character of name.toLowerCase()) {
    mixed = (mixed * 31 + (character.codePointAt(0) ?? 0)) % 1_000_003;
  }
  // Names that differ in a letter are far from each other so.
  return { letters: lettersOf(name), hue: (mixed * 137) % FULL_TURN };
};
