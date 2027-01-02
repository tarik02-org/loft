import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows } from "@loft/database/Store";
import { isThisComputer, overTls } from "@loft/domain/ownTls";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Digest from "effect/crypto/Digest";
import * as Base64 from "effect/encoding/Base64";
import * as SqlClient from "effect/sql/SqlClient";

import { Site } from "../site/Site.ts";
import { Certificates } from "./Certificates.ts";
import type { Certified } from "./Certificates.ts";
import { OWN_TLS_PLACE } from "./places.ts";
import { Secrets } from "./Secrets.ts";
import { otherThan, OwnTls } from "./OwnTls.ts";
import type { Answering } from "./OwnTls.ts";

const asKept = rows(
  Schema.Struct({
    number: Schema.Int,
    certificate: Schema.String,
    signer: Schema.NullOr(Schema.String),
    sealed: Schema.Uint8Array,
    isOld: Schema.Boolean,
  }),
);

/** So long a key is used. */
const LASTS = "1 year";
/** How often a server looks whether it has become old, or another server has made the next one. */
const LOOKS = Duration.minutes(1);
/** So many keys back one may know, and still find the way: what checks the certificates goes no further. */
const FOLLOWED = 6;

const makeOwnTls = Effect.fn("makeOwnTls")(function* () {
  const { home } = yield* Site;
  if (home.startsWith("https:")) {
    const nowInTls = Effect.undefined;
    const each = Stream.make(undefined);
    const changedFrom = Effect.fnUntraced(function* () {
      return yield* Effect.never;
    });
    const offered = Effect.undefined;
    const newKey = Effect.void;

    return OwnTls.of({ now: nowInTls, each, changedFrom, offered, newKey });
  }
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const digest = yield* Digest.Digest;
  const certificates = yield* Certificates;

  const pinOf = (key: Uint8Array) => Effect.map(Effect.orDie(digest.digest(Digest.sha256, key)), Base64.encode);

  /** The keys, the last one first. */
  const kept = Effect.flatMap(now, (time) =>
    query(
      asKept(sql`
        SELECT number, certificate, signer, sealed, made_at < ${time} - ${LASTS}::interval AS "isOld"
        FROM own_tls ORDER BY number DESC
      `),
    ),
  );
  /** Whichever server is there first makes it for all on this database. */
  const keep = Effect.fnUntraced(function* (
    number: number,
    { certificate, key, signer }: Certified & { readonly signer?: string },
  ) {
    const sealed = yield* secrets.seal(key, OWN_TLS_PLACE);
    yield* query(sql`
      INSERT INTO own_tls (number, certificate, signer, sealed, made_at)
      VALUES (${number}, ${certificate}, ${signer ?? null}, ${sealed}, ${yield* now})
      ON CONFLICT DO NOTHING
    `);
  });

  const read: Effect.Effect<Answering & { readonly number: number; readonly isOld: boolean }> = Effect.gen(
    function* () {
      const all = yield* kept;
      const [last] = all;
      if (last === undefined) {
        yield* keep(1, yield* certificates.make);
        return yield* read;
      }
      const { number, certificate, sealed, isOld } = last;
      const key = yield* Effect.option(secrets.open(sealed, OWN_TLS_PLACE));
      if (Option.isNone(key)) {
        // The server has another key for its secrets than it had, and is another Loft to whom this one was known.
        yield* Effect.logWarning("The key that Loft answers HTTPS with does not open, and is made anew");
        yield* query(sql`DELETE FROM own_tls WHERE number <= ${number}`);
        return yield* read;
      }
      // Nobody has signed for the first one, which stands for itself.
      const before = all.slice(1, FOLLOWED + 2).map((one) => one.signer ?? one.certificate);
      return {
        number,
        isOld,
        key: key.value,
        certificates: [certificate, ...before].join("\n"),
        pin: yield* pinOf(certificates.keyOf(certificate)),
      };
    },
  );
  const current = yield* SubscriptionRef.make(yield* read);
  const take = Effect.gen(function* () {
    const latest = yield* read;
    if (latest.pin !== (yield* SubscriptionRef.get(current)).pin) {
      yield* SubscriptionRef.set(current, latest);
    }
    return latest;
  });
  /** The next one, unless another server has made it meanwhile. */
  const follow = Effect.fnUntraced(function* ({ number, key }: Effect.Success<typeof read>) {
    yield* keep(number + 1, yield* certificates.makeAfter(key));
    yield* take;
  });
  yield* take.pipe(
    Effect.flatMap((last) => (last.isOld ? follow(last) : Effect.void)),
    // BOUNDARY: A failed renewal must not stop the next check while the current certificate is in use.
    Effect.ignoreCause({ log: true }),
    Effect.delay(LOOKS),
    Effect.forever,
    Effect.forkScoped,
  );

  // What stands before Loft may speak HTTP alone. Then what is said to go over TLS would get nowhere.
  const isReached = Effect.gen(function* () {
    const found = yield* certificates.keyAt(new URL(overTls(home)));
    return found !== undefined && (yield* pinOf(found)) === (yield* SubscriptionRef.get(current)).pin;
  });
  const isKnownReached = yield* Effect.cachedWithTTL(isReached, Duration.minutes(1));

  const nowInTls = SubscriptionRef.get(current);
  const each = SubscriptionRef.changes(current);
  const changedFrom = Effect.fnUntraced(function* (pin: string | undefined) {
    return yield* otherThan(SubscriptionRef.changes(current), pin);
  });

  const offered = isThisComputer(new URL(home).hostname)
    ? Effect.undefined
    : Effect.gen(function* () {
        return (yield* isKnownReached) ? (yield* SubscriptionRef.get(current)).pin : undefined;
      });

  const newKey = Effect.flatMap(read, follow);

  return OwnTls.of({ now: nowInTls, each, changedFrom, offered, newKey });
});

export const OwnTlsLive = Layer.effect(OwnTls, makeOwnTls());
