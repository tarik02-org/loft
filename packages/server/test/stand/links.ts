import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Socket from "effect/socket/Socket";

/** `Open` passes all on. `Cut` refuses and ends what is there. `Silent` takes all and says nothing, as a lost network does. */
export type Passing = "Open" | "Cut" | "Silent";

export interface Place {
  readonly host: string;
  readonly port: number;
}

/** Listens at a place and passes each connection on to where `next` says, until the scope closes. */
export const makeLink = Effect.fn("makeLink")(function* (at: Place, next: Effect.Effect<Place | undefined>) {
  let carried = 0;
  const passing = yield* Ref.make<Passing>("Open");
  const broken = yield* Ref.make(yield* Deferred.make<void>());

  const carry = Effect.fnUntraced(function* (from: Socket.Socket, to: Socket.Socket) {
    const pull = yield* Socket.readerBytes(from);
    const { writeAll } = yield* to.writer;
    return yield* Effect.forever(
      Effect.gen(function* () {
        const bytes = yield* pull;
        if ((yield* Ref.get(passing)) !== "Silent") {
          carried += bytes.reduce((sum, { length }) => sum + length, 0);
          yield* writeAll(bytes);
        }
      }),
    );
  });

  const pass = Effect.fnUntraced(function* (caller: Socket.Socket) {
    // Else it stays half open, and whoever called waits for an answer.
    const connection = yield* Effect.serviceOption(NodeSocket.NetSocket);
    yield* Effect.addFinalizer(() => Effect.sync(() => Option.getOrUndefined(connection)?.destroy()));
    const over = Deferred.await(yield* Ref.get(broken));
    const to = yield* next;
    if (to === undefined || (yield* Ref.get(passing)) === "Cut") {
      return;
    }

    const answerer = yield* NodeSocket.makeNet({ ...to, openTimeout: "5 seconds" });
    yield* Effect.raceAllFirst([carry(caller, answerer), carry(answerer, caller), over]);
  }, Effect.scoped);

  const server = yield* NodeSocketServer.make(at);
  yield* Effect.forkScoped(server.run((caller) => Effect.ignore(pass(caller))));

  const turn = Effect.fn("Link.turn")(function* (to: Passing) {
    yield* Ref.set(passing, to);
    if (to === "Cut") {
      yield* Deferred.succeed(yield* Ref.getAndSet(broken, yield* Deferred.make<void>()), undefined);
    }
  });

  // A server ends only once its connections have.
  yield* Effect.addFinalizer(() => turn("Cut"));
  return { at, turn, carried: () => carried };
});
export type Link = Effect.Success<ReturnType<typeof makeLink>>;
