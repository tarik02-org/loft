import type { Risk } from "@loft/domain/Request";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";

/** How long an agent waits for the person before it goes on without leave, by how much would be lost if it was wrong. */
export const Patience = Context.Reference<Readonly<Record<Risk, Duration.Duration>>>("@loft/server/access/Patience", {
  defaultValue: () => ({ small: Duration.minutes(2), great: Duration.minutes(10) }),
});

/** So long that time stands still after the person has done something where they see the request. */
export const HELD_FOR = Duration.minutes(1);

/** For how long a yes is good that came after that. */
export const LATE_YES_LASTS = Duration.hours(1);
