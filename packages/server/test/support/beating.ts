import type * as Thread from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";

import { Terminals } from "../../src/terminals/Terminals.ts";
import { Threads } from "../../src/threads/Threads.ts";
import { linesIn } from "./plain.ts";

interface Beating {
  readonly id: Thread.ThreadId;
  /** Has a line for each time that it printed. */
  readonly beats: string;
  readonly go: string;
}

/** A command that prints all the time, and ends only once somebody lets it. */
export const beating = ({ beats, go }: Pick<Beating, "beats" | "go">) =>
  `i=0; while [ ! -e ${go} ]; do i=$((i+1)); echo beat $i; echo >> ${beats}; sleep 0.2; done; echo tested`;

/** Until what it prints from now on is kept. */
export const beatsOn = Effect.fnUntraced(function* ({ id, beats }: Pick<Beating, "id" | "beats">) {
  const before = yield* linesIn(beats, 1);
  const terminals = yield* Terminals;
  const thread = yield* (yield* Threads).get(id);
  yield* Effect.gen(function* () {
    const texts = yield* Effect.forEach(yield* terminals.commands(thread), (one) => terminals.text(one.id));
    return texts.join("");
  }).pipe(waitUntil(`beat ${before + 1} of the command`, (text) => text.includes(`beat ${before + 1}\n`)));
});
