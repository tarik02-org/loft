import * as Effect from "effect/Effect";
import type { Protocol } from "effect/rpc/RpcClient";
import * as RpcClient from "effect/rpc/RpcClient";
import type { FromServerEncoded } from "effect/rpc/RpcMessage";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { expect, it } from "@effect/vitest";

import { tellingUnread } from "#/connection/unread.ts";

class Asked extends RpcGroup.make(
  Rpc.make("stores", { success: Schema.Struct({ stores: Schema.Array(Schema.String) }) }),
  Rpc.make("news", { success: Schema.Literals(["here", "gone"]), stream: true }),
) {}

/** How often it was told that an answer or an event cannot be read, once the server has said this to all requests. */
const untold = (say: (requestId: string | number) => FromServerEncoded) =>
  Effect.gen(function* () {
    let times = 0;
    let listener: ((message: FromServerEncoded) => Effect.Effect<void>) | undefined;
    const server: Protocol["Service"] = {
      run: (_client, take) => {
        listener = take;
        return Effect.never;
      },
      send: (_client, message) =>
        message._tag === "Request" ? (listener?.(say(message.id)) ?? Effect.void) : Effect.void,
      supportsAck: true,
      supportsTransferables: false,
      codecFor: Schema.toCodecJson,
    };
    const client = yield* RpcClient.make(Asked).pipe(
      Effect.provideService(
        RpcClient.Protocol,
        tellingUnread(server, () => {
          times += 1;
        }),
      ),
    );
    return { client, times: () => times };
  });

it.effect("tells of an answer and of an event that it cannot read, but not of what the server refuses", () =>
  Effect.gen(function* () {
    const answering = (value: unknown) =>
      untold((requestId) => ({ _tag: "Exit", requestId, exit: { _tag: "Success", value } }));
    const fine = yield* answering({ stores: ["loft"], more: 1 });
    yield* fine.client.stores();
    const less = yield* answering({});
    yield* Effect.exit(less.client.stores());
    const other = yield* untold((requestId) => ({ _tag: "Chunk", requestId, values: ["away"] }));
    yield* Effect.exit(Stream.runDrain(other.client.news()));
    const broken = yield* untold((requestId) => ({
      _tag: "Exit",
      requestId,
      exit: { _tag: "Failure", cause: [{ _tag: "Die", defect: "no luck" }] },
    }));
    yield* Effect.exit(broken.client.stores());
    expect([fine, less, other, broken].map(({ times }) => times())).toEqual([0, 1, 1, 0]);
  }),
);

it.effect("tells of a request that the server does not know", () =>
  Effect.gen(function* () {
    const { client, times } = yield* untold((requestId) => ({
      _tag: "Exit",
      requestId,
      exit: { _tag: "Failure", cause: [{ _tag: "Die", defect: "Unknown request tag: stores" }] },
    }));
    yield* Effect.exit(client.stores());
    expect(times()).toBe(1);
  }),
);
