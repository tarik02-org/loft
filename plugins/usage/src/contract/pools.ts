import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";

export const FIVE_HOURS = Duration.toMillis("5 hours");
export const WEEK = Duration.toMillis("7 days");

/** Parses an ISO timestamp into epoch milliseconds, or `null` if missing or invalid. */
export const resetAt = (at: string | null | undefined): number | null =>
  at === null || at === undefined
    ? null
    : Option.match(DateTime.make(at), { onNone: () => null, onSome: DateTime.toEpochMillis });

/** What a model is called: by its provider, by people, and by who made it. */
interface Named {
  readonly id: string;
  readonly name: string;
  readonly made?: string;
}

/**
 * The models that share a limit, by what that is called: those that have it in one of their names. `null` where none
 * has, as it is not known then which they are.
 */
export const modelsOfPool = (pool: string | null, models: ReadonlyArray<Named>): ReadonlyArray<string> | null => {
  if (pool === null) {
    return null;
  }
  const those = models.filter(({ id, name, made = "" }) =>
    [id, name, made].some((one) => one.toLowerCase().includes(pool.toLowerCase())),
  );
  return those.length === 0 ? null : those.map(({ id }) => id);
};
