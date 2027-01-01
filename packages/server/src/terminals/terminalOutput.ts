import { asked, orDieAway } from "@loft/database/Store";
import { NotFound } from "@loft/domain/error";
import type * as Terminal from "@loft/domain/Terminal";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

import type { Chunk } from "../secrets/mask.ts";
import type { TerminalEvent } from "./Terminals.ts";
import type { TerminalHolds } from "./terminalHolds.ts";
import { withoutLogins } from "./terminalQuestions.ts";
import { TerminalStore } from "./TerminalStore.ts";

/** How much of what a terminal printed is kept. */
const KEPT_BYTES = 16 * 1024 * 1024;

/** How often is looked for what another server stored of a terminal. */
const ELSEWHERE = Duration.seconds(1);

/** What terminals print and how they end, for those who watch. */
export const makeTerminalOutput = Effect.fn("makeTerminalOutput")(function* (holds: TerminalHolds) {
  const store = yield* TerminalStore;
  /** Says that a terminal printed or ended. What it printed is always read from the database. */
  const changes = yield* PubSub.unbounded<Terminal.TerminalId>();

  return {
    keep: Effect.fnUntraced(function* (id: Terminal.TerminalId, chunk: Chunk) {
      yield* holds.keep(id, chunk, KEPT_BYTES);
      yield* PubSub.publish(changes, id);
    }, orDieAway),
    end: Effect.fnUntraced(function* (id: Terminal.TerminalId, state: Terminal.TerminalState, exitCode: number | null) {
      yield* asked(store.change(id, { state, exitCode }));
      yield* PubSub.publish(changes, id);
    }, orDieAway),
    endOperation: Effect.fnUntraced(function* (
      id: Terminal.TerminalId,
      state: "lost" | "exited",
      exitCode: number | null,
      explicit = false,
    ) {
      const ended = yield* asked(store.updateOperation(id, explicit ? null : holds.server, { state, exitCode }));
      if (ended) {
        yield* PubSub.publish(changes, id);
      }
      return ended;
    }, orDieAway),
    /** What it printed, as an agent may read it. */
    text: Effect.fnUntraced(function* (id: Terminal.TerminalId, plain = TerminalText.make(withoutLogins)) {
      const chunks = yield* asked(store.output(id, 0));
      return chunks.map(({ bytes }) => plain.push(bytes)).join("") + plain.end();
    }, orDieAway),
    watch: (id: Terminal.TerminalId): Stream.Stream<TerminalEvent, NotFound> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(changes);
          let position = 0;
          let isCaughtUp = false;
          let awaitingLaunch = false;
          const news = Effect.gen(function* () {
            // Read before the output: once it says the terminal ended, everything it printed is stored.
            const terminal = (yield* asked(store.get(id))) ?? (yield* new NotFound({ entity: "Terminal", id }));
            awaitingLaunch = terminal.operation !== null && terminal.keptId === null;
            const chunks = yield* asked(store.output(id, position));
            const events: TerminalEvent[] = chunks.map(({ bytes }) => ({ _tag: "Output", bytes }));
            const last = chunks.at(-1);
            position = last === undefined ? position : last.offset + last.bytes.length;
            if (!isCaughtUp) {
              isCaughtUp = true;
              events.push({ _tag: "CaughtUp" });
            }
            if (terminal.state !== "running") {
              events.push({ _tag: "Ended", state: terminal.state, exitCode: terminal.exitCode });
            }
            return events;
          }).pipe(orDieAway);
          const later = Stream.fromSubscription(subscription).pipe(
            Stream.filter((changed) => changed === id),
            // Another server can stop a pending launch even while this server holds it.
            Stream.merge(Stream.filter(Stream.tick(ELSEWHERE), () => awaitingLaunch || !holds.isHere(id))),
            Stream.mapEffect(() => news),
          );
          return Stream.concat(Stream.fromEffect(news), later).pipe(
            Stream.flatMap((events) => Stream.fromIterable(events)),
            Stream.takeUntil((event) => event._tag === "Ended"),
          );
        }),
      ),
  };
});
export type TerminalOutput = Effect.Success<ReturnType<typeof makeTerminalOutput>>;
