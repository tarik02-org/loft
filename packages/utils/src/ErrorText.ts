/** What a failure says of itself, where nothing is known of it. */
export const of = (failure: unknown): string => (failure instanceof Error ? failure.message : String(failure));

/** How deep it is looked for what made something fail: one that is its own cause would have no end. */
const DEEPEST = 8;

/** A failure and what made it fail, one after another, as far as they are errors. */
export function causesOf(
  failure: unknown,
  causeOf: (error: Error) => unknown = ({ cause }) => cause,
): ReadonlyArray<Error> {
  const all: Array<Error> = [];
  for (let current = failure; current instanceof Error && all.length < DEEPEST; current = causeOf(current)) {
    all.push(current);
  }
  return all;
}
