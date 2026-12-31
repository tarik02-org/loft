import type { ExecutionEnv, FileError, Result } from "@earendil-works/pi-durable/env";
import * as Effect from "effect/Effect";

import { FileFailed } from "./EnvironmentFiles.ts";
import { fromPi } from "./pi.ts";

export type FileContext = Parameters<ExecutionEnv["fileInfo"]>[1];

/** Asks for something of an environment's files. */
export const onFiles = <A>(use: (context: FileContext) => Promise<Result<A, FileError>>) =>
  fromPi("files", use).pipe(
    Effect.orDie,
    Effect.flatMap((result) =>
      result.ok ? Effect.succeed(result.value) : Effect.fail(new FileFailed({ message: result.error.message })),
    ),
  );
