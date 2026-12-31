import { asked, orDieAway } from "@loft/database/Store";
import { TerminalId } from "@loft/domain/Terminal";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { NOTHING_GIVEN } from "../credentials/given.ts";
import type { TerminalHolds } from "./terminalHolds.ts";
import type { TerminalOutput } from "./terminalOutput.ts";
import { recordTerminal } from "./terminalRecording.ts";
import type { LogOptions, TerminalLog } from "./Terminals.ts";
import { TerminalStore } from "./TerminalStore.ts";

const encoder = new TextEncoder();
/** Programs that have no terminal leave it out, and what comes after would stand further and further to the right. */
const RETURN = 13;
const LINE_FEED = 10;
const withReturns = (bytes: Uint8Array): Uint8Array =>
  bytes.includes(LINE_FEED)
    ? Uint8Array.from([...bytes].flatMap((byte) => (byte === LINE_FEED ? [RETURN, LINE_FEED] : [byte])))
    : bytes;

/** Writes what has no terminal of its own into one, where people and agents look for it. */
export const makeTerminalLog = Effect.fn("makeTerminalLog")(function* (output: TerminalOutput, holds: TerminalHolds) {
  const store = yield* TerminalStore;
  const random = yield* SecureRandom.SecureRandom;

  return Effect.fn("Terminals.log")(function* ({ thread, callId, environment, title, hidden }: LogOptions) {
    const fresh = TerminalId.make(yield* random.uuidV4());
    const isNew = yield* holds.add({
      id: fresh,
      environmentId: environment.id,
      projectId: thread.projectId,
      threadId: thread.id,
      callId,
      title,
      command: null,
      cwd: null,
      sealed: null,
      shell: null,
      readsInput: true,
      isLog: true,
    });
    const { id } = yield* store
      .ofCall(thread.id, callId)
      .pipe(asked, orDieAway, Effect.flatMap(Effect.fromNullishOr), Effect.orDie);
    if (!isNew) {
      yield* holds.reopen(id);
    }
    yield* holds.take(id);
    const recording = yield* recordTerminal(output, id, { ...NOTHING_GIVEN, hidden });
    let offset = yield* orDieAway(asked(store.endOf(id)));
    let exitCode: number | null = null;
    const take = (bytes: Uint8Array) => {
      const shown = withReturns(bytes);
      recording.take(shown, offset);
      offset += shown.length;
    };
    yield* Effect.addFinalizer(() =>
      Effect.andThen(
        recording.finish,
        Effect.suspend(() => output.end(id, "exited", exitCode)),
      ),
    );
    return {
      take,
      say: (text) => {
        take(encoder.encode(`[Loft: ${text}]\n`));
      },
      ended: (code) => {
        exitCode = code;
      },
    } satisfies TerminalLog;
  }, Effect.uninterruptible);
});
