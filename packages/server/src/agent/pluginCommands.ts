import * as Tool from "@loft/engine/Tool";
import type { Commands, Options } from "@loft/plugin/server/Commands";
import { printedText, runToEnd } from "@loft/plugin/server/EnvironmentProvider";
import * as JsonText from "@loft/utils/JsonText";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Record from "effect/Record";
import * as Semaphore from "effect/Semaphore";
import * as Redacted from "effect/Redacted";

import type { AccessCall } from "../access/Access.ts";
import { Access } from "../access/Access.ts";
import { hiddenIn } from "../credentials/given.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { makeMask, maskText } from "../secrets/mask.ts";
import { checkDeed } from "./holding.ts";
import { Places } from "./Places.ts";
import { InSandbox } from "./sandbox.ts";
import type { makeThreadCredentials } from "./threadCredentials.ts";

const stream = (hidden: ReadonlyArray<string>) => {
  const mask = makeMask(hidden);
  const printed = printedText({ most: TerminalText.USUAL.characters, from: "end" });
  let offset = 0;
  return {
    take: (bytes: Uint8Array) => {
      for (const chunk of mask.push({ bytes, offset })) {
        printed.take(chunk.bytes);
      }
      offset += bytes.length;
    },
    end: () => {
      for (const chunk of mask.end()) {
        printed.take(chunk.bytes);
      }
      const all = printed.whole();
      const text = TerminalText.endOf(all.text);
      return { text, isCut: all.isCut || text !== all.text };
    },
  };
};

type Operation =
  | { readonly _tag: "Run"; readonly argv: ReadonlyArray<string> }
  | { readonly _tag: "Shell"; readonly command: string };

export const makePluginCommands = Effect.fn("makePluginCommands")(function* (
  give: Effect.Success<ReturnType<typeof makeThreadCredentials>>["give"],
  slots: Semaphore.Semaphore,
) {
  const access = yield* Access;
  const { named } = yield* Places;
  const programs = yield* EnvironmentPrograms;

  return (id: AccessCall): Commands => {
    // A call has one approval slot per target. Never race two operations for it.
    let used = false;

    const execute = Effect.fn("Commands.execute")(function* (
      { at, cwd, timeout, credentials = {} }: Options,
      operation: Operation,
    ) {
      if (used) {
        return yield* Tool.failed("Run one command per tool call.");
      }
      used = true;
      if (timeout !== undefined && (!Number.isFinite(timeout) || timeout <= 0)) {
        return yield* Tool.failed("Give a positive timeout in seconds.");
      }
      const words = operation._tag === "Run" ? operation.argv : [operation.command];
      if (!words[0] || words.some((word) => word.includes("\0")) || cwd?.includes("\0")) {
        return yield* Tool.failed("Give a program or command and leave out zero bytes.");
      }

      const place = yield* named(id.threadId, at, true);
      yield* place.canBeUsed;
      const target = place.programs;
      if (target === undefined) {
        return yield* Tool.failed("Name an attached environment with `at`.");
      }
      const { environment } = target;
      const folder = target.folder(cwd);
      const wanted = { ...credentials };
      const detail = JsonText.of({
        environment: environment.id,
        cwd: folder,
        ...operation,
        credentials: wanted,
        ...(timeout === undefined ? {} : { timeout }),
      });

      const { inSandbox = false } = yield* checkDeed(access, id, place, { kind: "command.run", at, detail });
      const given = yield* give(id.callId, wanted, {
        detail: `At ${place.name}: ${detail}`,
        place: { name: place.name, gives: place.gives.filter((way) => way === "environment") },
      });

      yield* Semaphore.takeScoped(slots, 1);
      const current = yield* named(id.threadId, place.name, true);
      if (
        current.programs?.environment.id !== environment.id ||
        !Equal.equals(current.programs.environment.target, environment.target) ||
        current.programs.folder(cwd) !== folder ||
        !Equal.equals(current.gives, place.gives)
      ) {
        return yield* Tool.failed("The environment or folder changed. Call again.");
      }
      yield* current.canBeUsed;
      const within = yield* Effect.provideService(current.programs.prepare(cwd), InSandbox, inSandbox);

      const hidden = hiddenIn(given);
      const stdout = stream(hidden);
      const stderr = stream(hidden);
      const on = { stdout: stdout.take, stderr: stderr.take };
      const start = { cwd: folder, env: Record.map(given.env, Redacted.value) };

      yield* yield* Tool.CallNeedsEnd;
      yield* current.programs.wake;
      const open =
        operation._tag === "Run"
          ? programs.open(environment, { ...start, argv: [...within, ...operation.argv] }, on)
          : programs.openCommand(environment, { ...start, command: operation.command, within }, on);
      const exitCode = yield* runToEnd(open, {
        timeout: timeout === undefined ? Duration.infinity : Duration.seconds(timeout),
        late: (time) => Tool.failed(`Command timed out after ${time}.`),
      }).pipe(Effect.mapError((error) => Tool.failed(maskText(hidden, error.message))));

      const out = stdout.end();
      const err = stderr.end();
      return { exitCode, stdout: out.text, stderr: err.text, isCut: out.isCut || err.isCut };
    }, Effect.scoped);

    return {
      run: ({ argv, ...options }) => execute(options, { _tag: "Run", argv: [...argv] }),
      shell: ({ command, ...options }) => execute(options, { _tag: "Shell", command }),
    };
  };
});
