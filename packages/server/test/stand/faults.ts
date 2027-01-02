/* oxlint-disable loft/tests-wait -- No test: it lets real servers work in real time, and what takes too long is what it looks for. */
import { waitUntil } from "@loft/domain/testing/waiting";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { Host, Pair } from "./pair.ts";

/** Longer than the 12 seconds after which a runner loses its shards, and than a thread's lease. */
const AWAY = "40 seconds";
const SHORT = "4 seconds";

const restart = ({ node }: Host) => Effect.andThen(node.stop(), node.start());

/** What happens to the servers and the ways between them, one after the other. Each ends with all as it was. */
export const faultsOf = ({ a, b, balancer }: Pair) => {
  const both = balancer.well.pipe(waitUntil("both servers to be well", ({ length }) => length === 2));
  const away = (begin: Effect.Effect<unknown>, end: Effect.Effect<unknown>, time: Duration.Input = AWAY) =>
    Effect.gen(function* () {
      yield* begin;
      yield* Effect.sleep(time);
      yield* end;
      yield* both;
    });
  const database = (how: "Cut" | "Silent", hosts: ReadonlyArray<Host>, time: Duration.Input = AWAY) =>
    away(
      Effect.forEach(hosts, (host) => host.database.turn(how)),
      Effect.forEach(hosts, (host) => Effect.andThen(host.database.turn("Cut"), host.database.turn("Open"))),
      time,
    );
  const between = (how: "Cut" | "Silent") =>
    away(
      Effect.forEach([a, b], ({ peer }) => peer.turn(how)),
      Effect.forEach([a, b], ({ peer }) => Effect.andThen(peer.turn("Cut"), peer.turn("Open"))),
    );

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
    "cut the servers apart": between("Cut"),
    "lose what the servers send each other": between("Silent"),
    "cut a from the database": database("Cut", [a]),
    "lose what a and the database send each other": database("Silent", [a]),
    "cut both from the database shortly": database("Cut", [a, b], SHORT),
    "cut both from the database": database("Cut", [a, b]),
  };
};
