import * as NodeServices from "@effect/platform-node/NodeServices";
import { hasOrFails } from "@loft/domain/testing/programHere";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { installedProgram } from "../server/processes.ts";

/** The program that `pnpm install-claude` has put there: tests get none from the registry. */
export const findProgram = Effect.flatMap(installedProgram, Effect.fromOption);

/** Whether it was run here. Without the program there is nothing to test. */
export const hasProgram = await installedProgram.pipe(
  Effect.flatMap((program) => hasOrFails("Claude Agent", Option.isSome(program))),
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);
