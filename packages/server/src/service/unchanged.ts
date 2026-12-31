import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

import { ServiceProblem } from "./ServiceProblem.ts";

type Unwritten = Effect.Error<ReturnType<FileSystem.FileSystem["makeDirectory"]>>;

/** Says in words that `what` could not be changed on the disk. */
export const unchanged =
  (what: string) =>
  <A, R>(changing: Effect.Effect<A, Unwritten | ServiceProblem, R>) =>
    Effect.catchTag(changing, "PlatformError", ({ message }) =>
      Effect.fail(new ServiceProblem({ words: `Couldn't change ${what}: ${message}` })),
    );
