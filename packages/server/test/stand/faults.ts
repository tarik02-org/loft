/* oxlint-disable loft/tests-wait -- No test: it lets real servers work in real time, and what takes too long is what it looks for. */
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { Link } from "./links.ts";
import type { Host, Pair } from "./pair.ts";

/** Longer than the 12 seconds after which a runner loses its shards, and than a thread's lease. */
const AWAY = "40 seconds";
const SHORT = "4 seconds";
const LONGEST_RETURN = "2 minutes";

const restart = ({ node }: Host) => Effect.andThen(node.stop(), node.start());

/** What happens to the servers and the ways between them, one after the other. Each ends with all as it was. */
export const faultsOf = ({ a, b, balancer }: Pair) => {
  const both = balancer.well.pipe(
    waitUntil("both servers to be well", ({ length }) => length === 2),
    Effect.timeoutOrElse({
      duration: LONGEST_RETURN,
      orElse: () => Effect.die(new Error(`Not both servers were well ${LONGEST_RETURN} after it`)),
    }),
  );
  const away = (begin: Effect.Effect<unknown>, end: Effect.Effect<unknown>, time: Duration.Input = AWAY) =>
    Effect.gen(function* () {
      yield* begin;
      yield* Effect.sleep(time);
      yield* end;
      yield* both;
    });
  const without = (links: ReadonlyArray<Link>, how: "Cut" | "Silent", time: Duration.Input = AWAY) =>
    Effect.gen(function* () {
      const before = links.map(({ stopped }) => stopped());
      yield* Effect.forEach(links, ({ turn }) => turn(how));
      yield* Effect.sleep(time);
      const isFelt = links.every(({ stopped }, nth) => stopped() > (before[nth] ?? 0));
      yield* Effect.forEach(links, ({ turn }) => Effect.andThen(turn("Cut"), turn("Open")));
      yield* both;
      yield* isFelt ? Effect.void : Effect.die(new Error("Nothing was sent where it was cut"));
    });

  return {
    nothing: both,
    "kill a": away(a.node.kill(), a.node.start()),
    "kill b": away(b.node.kill(), b.node.start()),
    "pause a": away(a.node.pause(), a.node.goOn()),
    "pause b": away(b.node.pause(), b.node.goOn()),
    "pause a shortly": away(a.node.pause(), a.node.goOn(), SHORT),
    "restart one after the other": Effect.gen(function* () {
      yield* restart(a);
      yield* both;
      yield* restart(b);
      yield* both;
    }),
    "cut the servers apart": without([a.peer, b.peer], "Cut"),
    "lose what the servers send each other": without([a.peer, b.peer], "Silent"),
    "cut a from the database": without([a.database], "Cut"),
    "lose what a and the database send each other": without([a.database], "Silent"),
    "cut both from the database shortly": without([a.database, b.database], "Cut", SHORT),
    "cut both from the database": without([a.database, b.database], "Cut"),
  };
};
