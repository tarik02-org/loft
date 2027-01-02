import * as NodeSocket from "@effect/platform-node/NodeSocket";
import { connectionOver } from "@loft/plugin/server/PortConnection";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import { makePortSockets } from "@loft/utils/adapters/NodePortSocket";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import ssh2 from "ssh2";
import type { Channel, Client } from "ssh2";

/** So many programs may be connected to one socket at once. Whatever runs there can open them, and each takes memory here. */
const MOST = 32;
/** So long the other end has to answer, in milliseconds. */
const PATIENCE = 20_000;

export class NotForwarded extends Schema.TaggedError<NotForwarded>()("NotForwarded", { message: Schema.String }) {}

/** Until both sides have said all, or one is gone. */
const join = Effect.fnUntraced(function* (channel: Channel, local: string) {
  yield* Effect.addFinalizer(() => Effect.sync(() => channel.destroy()));
  const there = yield* connectionOver(yield* NodeSocket.fromDuplex(Effect.succeed(channel)));
  const here = yield* connectionOver(yield* NodeSocket.makeNet({ path: local, allowHalfOpen: true }));
  yield* Effect.all([Stream.run(there.output, here.input), Stream.run(here.output, there.input)], {
    concurrency: "unbounded",
    discard: true,
  });
}, Effect.scoped);

/**
 * Has a server of SSH listen on a socket where it runs, until the scope closes. What connects there gets to one socket
 * here and to nothing else, whatever that server says. `ended` waits for its end.
 */
export const makeSocketForward = Effect.fn("makeSocketForward")(function* <E>(
  connect: Effect.Effect<PortConnection, E, Scope.Scope>,
  { socket, local }: { readonly socket: string; readonly local: string },
) {
  const sock = yield* (yield* makePortSockets())(connect);
  const run = yield* FiberSet.makeRuntime();
  const ended = yield* Deferred.make<void>();
  let open = 0;
  const client = yield* Effect.acquireRelease(
    Effect.callback<Client, NotForwarded>((resume) => {
      const made = new ssh2.Client();
      made.on("ready", () => {
        resume(Effect.succeed(made));
      });
      // The library would go on with one that makes no sense.
      made.on("error", ({ message }) => {
        resume(Effect.fail(new NotForwarded({ message })));
        sock.destroy();
      });
      made.on("close", () => {
        Deferred.doneUnsafe(ended, Effect.void);
        resume(Effect.fail(new NotForwarded({ message: "It ended before it was ready" })));
      });
      // The library leaves the socket open then.
      made.on("end", () => {
        sock.destroy();
      });
      made.on("unix connection", ({ socketPath }, accept, reject) => {
        // The library looks the path up in an object, where `__proto__` is always found.
        if (open >= MOST || socketPath !== socket) {
          reject();
          return;
        }
        open += 1;
        run(
          join(accept(), local).pipe(
            Effect.ignore({ log: "Debug" }),
            Effect.ensuring(
              Effect.sync(() => {
                open -= 1;
              }),
            ),
          ),
        );
      });
      // It is known by the way there, so it asks for no key, and its own proves nothing.
      made.connect({ sock, username: "loft", strictVendor: false, readyTimeout: PATIENCE, keepaliveInterval: 15_000 });
      return Effect.sync(() => {
        made.destroy();
      });
    }),
    (made) =>
      Effect.sync(() => {
        made.destroy();
      }),
  );
  const over = new NotForwarded({ message: "It ended before it listened there" });
  yield* Effect.callback<void, NotForwarded>((resume) => {
    if (sock.destroyed) {
      resume(Effect.fail(over));
      return;
    }
    client.openssh_forwardInStreamLocal(socket, (error) => {
      resume(error instanceof Error ? Effect.fail(new NotForwarded({ message: error.message })) : Effect.void);
    });
  }).pipe(Effect.raceFirst(Effect.andThen(Deferred.await(ended), Effect.fail(over))));
  return { ended: Deferred.await(ended) };
});
