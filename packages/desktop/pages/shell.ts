import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { LocalStep } from "../src/contract.ts";
import type { Ask, LocalProgressStep } from "../src/contract.ts";

declare global {
  interface Window {
    /** By the preload of these pages. */
    readonly loftPages: {
      readonly ask: (name: string, input: Schema.Json) => Promise<Schema.Json>;
      /** Hears what the shell is at as it installs Loft, until what this answers is called. */
      readonly heedLocalStep: (heed: (step: Schema.Json) => void) => () => void;
      /** Hears that what the page shows is another one now, also if that was before this is called. */
      readonly heedShown: (heed: () => void) => () => void;
    };
  }
}

export const Shell = Context.Reference("@loft/desktop/pages/Shell", { defaultValue: () => window.loftPages });

/** The shell did not answer, or not by the contract. */
export class ShellSilent extends Schema.TaggedError<ShellSilent>()("ShellSilent", { cause: Schema.Defect() }) {}

/** Asks the shell something. */
export const askShell = <Input, Answer>(
  { name, encodeInput, decodeAnswer }: Pick<Ask<Input, Answer>, "name" | "encodeInput" | "decodeAnswer">,
  input: Input,
): Effect.Effect<Answer, ShellSilent> =>
  Shell.pipe(
    Effect.flatMap((shell) =>
      Effect.tryPromise({
        try: () => shell.ask(name, encodeInput(input)),
        catch: (cause) => new ShellSilent({ cause }),
      }),
    ),
    Effect.flatMap((answer) => decodeAnswer(answer)),
    Effect.catchTag("SchemaError", (cause) => Effect.fail(new ShellSilent({ cause }))),
  );

export const hearShown = (hear: () => void) =>
  Effect.acquireRelease(
    Effect.map(Shell, (shell) => shell.heedShown(hear)),
    (stop) => Effect.sync(stop),
  );

export const hearLocalStep = (hear: (step: LocalProgressStep) => void) =>
  Effect.acquireRelease(
    Effect.map(Shell, (shell) =>
      shell.heedLocalStep((told) => {
        Option.map(LocalStep.decode(told), hear);
      }),
    ),
    (stop) => Effect.sync(stop),
  );
