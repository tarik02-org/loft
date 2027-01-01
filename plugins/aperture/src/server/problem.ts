import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { ApertureProblem } from "../Browser.ts";

/** Aperture answers in this time, or somebody has to look themselves. */
const PATIENCE = Duration.seconds(30);

/** What all of its calls fail with: a tag, and why. */
export interface Failed {
  readonly _tag: string;
  readonly message: string;
}

const isApertureProblem = Schema.is(ApertureProblem);

/** Says what went wrong with Aperture in words for people and agents. */
const problemOf = (address: string, error: Failed): ApertureProblem => {
  if (isApertureProblem(error)) {
    return error;
  }
  const { _tag, message } = error;
  switch (_tag) {
    case "Unauthorized":
      return new ApertureProblem({
        reason: { _tag: "SignIn" },
        detail: `${address} does not take the token. Give it another one in Connections → Aperture.`,
      });
    case "Forbidden":
      return new ApertureProblem({
        reason: { _tag: "Forbidden" },
        detail: `${address} does not let this token do that: ${message}`,
      });
    case "SessionNotFound":
      return new ApertureProblem({ reason: { _tag: "Missing" }, detail: `The session is not at ${address} any more.` });
    case "WorkspaceNotFound":
    case "SnapshotNotFound":
    case "NodeRefused":
    case "QuotaExceeded":
    case "RequestInvalid":
    case "SettingInvalid":
    case "SettingOutOfBounds":
    case "SessionHasNoNode":
      return new ApertureProblem({ reason: { _tag: "Refused" }, detail: `${address} refused: ${message || _tag}` });
    default:
      return new ApertureProblem({
        reason: { _tag: "Unavailable" },
        detail: `${address} did not answer as it should: ${message || _tag}`,
      });
  }
};

/** Waits for Aperture only so long, and says what went wrong. */
export const answered =
  (address: string, patience: Duration.Input = PATIENCE) =>
  <A, E extends Failed, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, ApertureProblem, R> =>
    effect.pipe(
      Effect.timeout(patience),
      // BOUNDARY: Each Aperture endpoint has a different error union; problemOf translates every response and timeout for callers.
      Effect.mapError((error) => problemOf(address, error)),
    );
