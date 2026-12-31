import * as Bytes from "effect/Bytes";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { printedText, ProviderError, runToEnd } from "@loft/plugin/server/EnvironmentProvider";
import type { EnvironmentProvider, MachineRef } from "@loft/plugin/server/EnvironmentProvider";

/** A machine of a provider that is awake. */
export interface Inside {
  readonly provider: EnvironmentProvider;
  readonly ref: MachineRef;
}

interface Ran {
  readonly exitCode: number;
  readonly stdout: Uint8Array;
  /** The end of what it complained of. */
  readonly stderr: string;
}

/** Runs a program in a machine to its end by its provider alone, which is for what comes before Pi's daemon is there. */
export const runInside = Effect.fn("runInside")(function* (
  { provider, ref }: Inside,
  argv: ReadonlyArray<string>,
  {
    input,
    timeout = Duration.minutes(1),
  }: {
    readonly input?: Uint8Array;
    readonly timeout?: Duration.Duration;
  } = {},
): Effect.fn.Return<Ran, ProviderError> {
  const chunks: Array<Uint8Array> = [];
  const said = printedText({ most: 4000, from: "end" });
  const program = provider.open(ref, argv, {
    stdout: (bytes) => {
      chunks.push(bytes);
    },
    stderr: said.take,
  });
  const exitCode = yield* runToEnd(program, {
    input,
    timeout,
    late: (time) => new ProviderError({ reason: "Unavailable", detail: `It didn't respond within ${time}` }),
  });
  return { exitCode, stdout: Bytes.concat(chunks), stderr: said.whole().text };
});
