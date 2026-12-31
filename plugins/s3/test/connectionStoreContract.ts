import { expect, layer } from "@effect/vitest";
import { CredentialRef } from "@loft/domain/Credential";
import type { ZoneId } from "@loft/domain/Zone";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { BucketId, ConnectionId } from "../src/Connection.ts";
import type { OpenBucket, S3Connection } from "../src/Connection.ts";
import { ConnectionStore } from "../src/server/ConnectionStore.ts";

/** What connections are in, wherever that is kept. */
export class ConnectionGround extends Context.Service<ConnectionGround, { readonly zone: Effect.Effect<ZoneId> }>()(
  "@loft/plugin-s3/test/ConnectionGround",
) {}

const connectionIn = Effect.fnUntraced(function* (more: Partial<S3Connection> = {}) {
  const id = ConnectionId.make(crypto.randomUUID());
  return {
    id,
    name: `garage-${id}`,
    endpoint: "https://s3.example",
    region: "garage",
    credential: CredentialRef.make("loft/garage"),
    hasAll: false,
    except: [],
    zones: onlyIn(yield* (yield* ConnectionGround).zone),
    ...more,
  };
});
const bucketOf = (more: Partial<OpenBucket> = {}): OpenBucket => {
  const id = BucketId.make(crypto.randomUUID());
  return { id, name: `photos-${id}`, bucket: "photos", prefix: "", credential: null, about: "", ...more };
};

/** What `ConnectionStore` promises, whatever is behind it. */
export const connectionStoreContract = <E>(store: Layer.Layer<ConnectionStore | ConnectionGround, E>) => {
  layer(store)("connections that are kept", (it) => {
    it.effect("has one as it was said last, with its buckets by their names", () =>
      Effect.gen(function* () {
        const { all, put, putBucket, removeBucket } = yield* ConnectionStore;
        const connection = yield* connectionIn();
        const found = Effect.map(all, (list) => list.find(({ id }) => id === connection.id));
        yield* put(connection);
        expect(yield* found).toEqual({ ...connection, buckets: [] });
        const [last, first] = [bucketOf({ name: `z-${connection.id}` }), bucketOf({ name: `A-${connection.id}` })];
        yield* putBucket(connection.id, last);
        yield* putBucket(connection.id, first);
        const changed = { ...connection, region: "eu", hasAll: true, except: ["ledger", "a.b"], zones: ALL_ZONES };
        yield* put(changed);
        const narrow = { ...last, prefix: "logs/", credential: CredentialRef.make("loft/own"), about: "Logs" };
        yield* putBucket(connection.id, narrow);
        expect(yield* found).toEqual({ ...changed, buckets: [first, narrow] });
        yield* removeBucket(first.id);
        expect((yield* found)?.buckets).toEqual([narrow]);
      }),
    );

    it.effect("has no two of one name, also where only capitals differ", () =>
      Effect.gen(function* () {
        const { put, putBucket } = yield* ConnectionStore;
        const connection = yield* connectionIn();
        yield* put(connection);
        const again = yield* connectionIn({ name: connection.name.toUpperCase() });
        expect((yield* Effect.exit(put(again)))._tag).toBe("Failure");
        const bucket = bucketOf();
        yield* putBucket(connection.id, bucket);
        const other = bucketOf({ name: bucket.name.toUpperCase() });
        expect((yield* Effect.exit(putBucket(connection.id, other)))._tag).toBe("Failure");
      }),
    );

    it.effect("lets the buckets go with their connection", () =>
      Effect.gen(function* () {
        const { all, put, putBucket, remove } = yield* ConnectionStore;
        const [one, other] = [yield* connectionIn(), yield* connectionIn()];
        yield* put(one);
        yield* put(other);
        const bucket = bucketOf();
        yield* putBucket(one.id, bucket);
        yield* remove(one.id);
        yield* putBucket(other.id, { ...bucket, id: BucketId.make(crypto.randomUUID()) });
        const left = yield* all;
        expect(left.some(({ id }) => id === one.id)).toBe(false);
        expect(left.find(({ id }) => id === other.id)?.buckets).toHaveLength(1);
      }),
    );
  });
};
