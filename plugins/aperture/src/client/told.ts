import * as Schema from "effect/Schema";

import { ApertureProblem } from "../Browser.ts";

const isApertureProblem = Schema.is(ApertureProblem);

/** Whether somebody suspended the browser, and it waits to be resumed. */
export const saysSuspended = (problem: unknown): boolean =>
  isApertureProblem(problem) && problem.reason._tag === "Suspended";

/** Whether Aperture has nothing of the kind any more. */
export const saysMissing = (problem: unknown): boolean =>
  isApertureProblem(problem) && problem.reason._tag === "Missing";

/** What a person is told of a failure: what Aperture says, or that Loft itself did not answer. */
export const toldOf = (problem: unknown): Error =>
  isApertureProblem(problem) ? problem : new Error("Loft's server isn't responding.");
