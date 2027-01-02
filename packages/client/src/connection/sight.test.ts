import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Protocol } from "effect/rpc/RpcClient";
import { RpcClientDefect, RpcClientError } from "effect/rpc/RpcClientError";
import type { FromClientEncoded, FromServerEncoded } from "effect/rpc/RpcMessage";
import * as TestClock from "effect/testing/TestClock";

import { runIn } from "#/connection/place.ts";
import { followSight, isResting, restingUnseen } from "#/connection/sight.ts";
import { placeOf } from "#/testing/place.ts";

const LOST = new RpcClientError({ reason: new RpcClientDefect({ message: "lost", cause: undefined }) });
const CLIENT = 1;
const KINDS = { live: "sight", changes: "stream", list: "read" } as const;

let show: (isSeen: boolean) => void = () => undefined;
runIn(
  placeOf({
    followSight: (tell) => {
      show = tell;
      tell(true);
      return () => undefined;
    },
  }),
);

const words = (message: FromClientEncoded) =>
  message._tag === "Request"
    ? `${message.tag} ${message.id}`
    : `${message._tag} ${"requestId" in message ? message.requestId : ""}`;
/** The app on one side, and on the other what the server hears, as long as there is a connection. */
const setting = Effect.gen(function* () {
  const sent: Array<string> = [];
  const lost: Array<string | number> = [];
  let isThere = true;
  let listener: ((message: FromServerEncoded) => Effect.Effect<void>) | undefined;

  const socket: Protocol["Service"] = {
    run: (_client, take) => {
      listener = take;
      return Effect.never;
    },
    send: (_client, message) =>
      Effect.suspend(() => {
        if (!isThere) {
          return Effect.fail(LOST);
        }
        sent.push(words(message));
        return Effect.void;
      }),
    supportsAck: true,
    supportsTransferables: false,
    codecFor: (schema) => schema,
  };
  yield* Effect.forkScoped(followSight, { startImmediately: true });
  const protocol = yield* restingUnseen(socket, KINDS);
  yield* Effect.forkScoped(
    protocol.run(CLIENT, (message) =>
      Effect.sync(() => {
        if (message._tag === "ClientProtocolError") {
          lost.push(...(message.requestIds ?? []));
        }
      }),
    ),
    { startImmediately: true },
  );
  const settle = Effect.repeat(Effect.yieldNow, { times: 20 });

  return {
    sent,
    lost,
    ask: (tag: string, id: string) =>
      Effect.andThen(
        Effect.ignore(protocol.send(CLIENT, { _tag: "Request", id, tag, payload: {}, headers: [] }, undefined)),
        settle,
      ),
    leave: (requestId: string) => Effect.ignore(protocol.send(CLIENT, { _tag: "Interrupt", requestId }, undefined)),
    hide: Effect.andThen(
      Effect.sync(() => show(false)),
      settle,
    ),
    come: Effect.andThen(
      Effect.sync(() => show(true)),
      settle,
    ),
    passes: (time: "59 seconds" | "1 minute") => Effect.andThen(TestClock.adjust(time), settle),
    lose: Effect.suspend(() => {
      isThere = false;
      // As `sendingAgain` tells it: what it was never given is not lost.
      return Effect.andThen(
        listener?.({ _tag: "ClientProtocolError", error: LOST, requestIds: [] }) ?? Effect.void,
        settle,
      );
    }),
    comeBack: Effect.sync(() => {
      isThere = true;
    }),
  };
});

it.effect("ends what is only seen after a minute out of sight, and nothing else", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    yield* at.ask("live", "1");
    yield* at.ask("changes", "2");
    yield* at.hide;
    yield* at.passes("59 seconds");
    expect(isResting()).toBe(false);
    yield* at.passes("1 minute");
    expect(isResting()).toBe(true);
    yield* at.ask("list", "3");
    expect(at.sent).toEqual(["live 1", "changes 2", "Interrupt 1", "list 3"]);
    // Who follows it asks anew by that.
    expect(at.lost).toEqual(["1"]);
  }),
);

it.effect("asks for it once somebody can see it again, and for nothing that was given up meanwhile", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    yield* at.hide;
    yield* at.passes("1 minute");
    yield* at.ask("live", "1");
    yield* at.ask("live", "2");
    yield* at.leave("1");
    expect(at.sent).toEqual([]);
    yield* at.come;
    expect(at.sent).toEqual(["live 2"]);
  }),
);

it.effect("asks for nothing by many quick changes", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    yield* at.ask("live", "1");
    for (let times = 0; times < 20; times += 1) {
      yield* at.hide;
      yield* at.passes("59 seconds");
      yield* at.come;
    }
    expect(at.sent).toEqual(["live 1"]);
  }),
);

it.effect("keeps what waits through a lost connection, and says so if there is none when somebody comes back", () =>
  Effect.gen(function* () {
    const at = yield* setting;
    yield* at.hide;
    yield* at.passes("1 minute");
    yield* at.ask("live", "1");
    yield* at.lose;
    yield* at.come;
    expect(at.sent).toEqual([]);
    expect(at.lost).toEqual(["1"]);
    yield* at.comeBack;
    yield* at.ask("live", "2");
    expect(at.sent).toEqual(["live 2"]);
  }),
);
