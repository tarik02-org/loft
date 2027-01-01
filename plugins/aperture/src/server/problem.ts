import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { ApertureProblem } from "../Browser.ts";

/** Aperture answers in this time, or somebody has to look themselves. */
const PATIENCE = Duration.seconds(30);

/** What all of its calls fail with: a tag, and why. */
export interface Failed {
  readonly _tag: string;
  readonly message: string;
}

/** Says what went wrong with Aperture in words for people and agents. */
const problemOf = (address: string, error: Failed): ApertureProblem => {
  const { _tag, message } = error;
  switch (_tag) {
    case "ApertureProblem":
      // SAFETY: only that class has this tag.
      return error as ApertureProblem;
    case "Unauthorized":
      return new ApertureProblem({
        reason: "SignIn",
        detail: `${address} does not take the token. Give it another one in Connections → Aperture.`,
      });
    case "Forbidden":
      return new ApertureProblem({
        reason: "Forbidden",
        detail: `${address} does not let this token do that: ${message}`,
      });
    case "SessionNotFound":
      return new ApertureProblem({ reason: "Missing", detail: `The session is not at ${address} any more.` });
    case "WorkspaceNotFound":
    case "SnapshotNotFound":
    case "NodeRefused":
    case "QuotaExceeded":
    case "RequestInvalid":
    case "SettingInvalid":
    case "SettingOutOfBounds":
    case "SessionHasNoNode":
      return new ApertureProblem({ reason: "Refused", detail: `${address} refused: ${message || _tag}` });
    default:
      return new ApertureProblem({
        reason: "Unavailable",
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
      Effect.mapError((error) => problemOf(address, error)),
    );
