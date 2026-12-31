// Not by `Intl.ListFormat`, which the engine of React Native has not.
const joined = (all: ReadonlyArray<string>, word: string): string =>
  all.length < 3 ? all.join(` ${word} `) : `${all.slice(0, -1).join(", ")}, ${word} ${all.at(-1)}`;

/** `a`, `a and b`, `a, b, and c`. */
export const and = (all: ReadonlyArray<string>): string => joined(all, "and");
/** `a`, `a or b`, `a, b, or c`. */
export const or = (all: ReadonlyArray<string>): string => joined(all, "or");
