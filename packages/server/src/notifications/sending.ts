import { ask } from "@loft/database/Store";
import { Pushed } from "@loft/domain/Notification";
import { makeGuardedFetch } from "@loft/mcp/guardedFetch";
import type { PrivateHosts } from "@loft/mcp/guardedFetch";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Aead from "effect/crypto/Aead";
import type * as Kdf from "effect/crypto/Kdf";
import type * as KeyAgreement from "effect/crypto/KeyAgreement";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Signature from "effect/crypto/Signature";

import { keepLooking } from "@loft/utils/keepLooking";
import { Secrets } from "../secrets/Secrets.ts";
import type { ServerKey } from "./serverKey.ts";
import { NotificationStore } from "./NotificationStore.ts";
import type { Sending, Target } from "./NotificationStore.ts";
import { LONGEST_PAUSE, pauseAfter } from "./saying.ts";
import type { makeSaying } from "./saying.ts";
import { encryptFor, proofFor } from "./webPush.ts";

const encodePushed = Schema.encodeEffect(Schema.fromJsonString(Pushed));

/** How long an answer of a push service may take. */
const PATIENCE = Duration.seconds(10);
const AT_ONCE = 8;
/** Longer than a try takes, so that no other server begins with it meanwhile. */
const BUSY = 60_000;
const LOOK_AGAIN = 60_000;
const AFTER_FAILURE = "5 seconds";

const ANSWER_BYTES = 10_000;

/**
 * What became of a message:
 *
 * - `Gone`: the browser does not listen there any more, and never will.
 * - `Refused`: this one is not taken, however often it is tried.
 * - `Away`: it may well be taken later.
 */
type Outcome =
  | { readonly _tag: "Sent" }
  | { readonly _tag: "Gone" }
  | { readonly _tag: "Refused"; readonly status: number }
  | { readonly _tag: "Away"; readonly after: number | undefined };

const retryAfter = (header: string | null, now: number): number | undefined => {
  if (header === null) {
    return undefined;
  }
  const seconds = Number(header);
  const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  return Number.isFinite(wait) && wait > 0 ? Math.min(wait, LONGEST_PAUSE) : undefined;
};

/** The most that a push service takes for a name of what a message is about. */
const TOPIC_LENGTH = 32;

/** Apple wants an address with https, and nothing else can be told of who runs this server. */
const contactOf = (origin: string): string => `https://${new URL(origin).host}`;

interface SendingOptions {
  readonly key: ServerKey;
  /** Those of push services that may be on this machine, for tests. */
  readonly privateHosts: PrivateHosts;
  readonly say: Effect.Success<ReturnType<typeof makeSaying>>;
}

const rowOf = ({ id }: Target) => ({ table: "push_devices", row: id });

/** Brings messages to push services, and tries again. */
export const makeSending = Effect.fn("makeSending")(function* ({ key, privateHosts, say }: SendingOptions) {
  const store = yield* NotificationStore;
  const secrets = yield* Secrets;
  const crypto = yield* Effect.context<
    Aead.Aead | Kdf.Kdf | KeyAgreement.KeyAgreement | SecureRandom.SecureRandom | Signature.Signature
  >();
  const guardedFetch = yield* makeGuardedFetch({ privateHosts, maxBytesOf: () => ANSWER_BYTES });

  const push = Effect.fn("Notifications.push")(function* (
    device: Target,
    message: Pushed,
    { lasts, isUrgent }: { readonly lasts: number; readonly isUrgent: boolean },
  ) {
    const [body, proof] = yield* Effect.all([
      encryptFor(device, yield* encodePushed(message)),
      proofFor(device.endpoint, contactOf(device.origin), yield* key.pair),
    ]).pipe(Effect.provideContext(crypto));
    // The push service keeps only the last one of each for a device that is away, and does not learn which thread it is.
    const topic = yield* secrets.fingerprint(new TextEncoder().encode(`push-topic:${message.tag}`));
    const answer = yield* Effect.tryPromise((signal) =>
      guardedFetch(device.endpoint, {
        method: "POST",
        // What it says is for the address that the browser gave, and for no other.
        redirect: "manual",
        signal,
        headers: {
          authorization: proof,
          "content-encoding": "aes128gcm",
          "content-type": "application/octet-stream",
          ttl: String(Math.ceil(lasts / 1000)),
          urgency: isUrgent ? "high" : "normal",
          topic: topic.slice(0, TOPIC_LENGTH),
        },
        body,
      }),
    ).pipe(
      Effect.tap((response) => Effect.promise(() => response.body?.cancel() ?? Promise.resolve())),
      Effect.timeout(PATIENCE),
      Effect.tapError((error) => Effect.logInfo("A push service did not answer", { error })),
      Effect.option,
    );
    if (Option.isNone(answer)) {
      return { _tag: "Away", after: undefined } satisfies Outcome;
    }
    const { status, ok, headers } = answer.value;
    if (ok) {
      return { _tag: "Sent" } satisfies Outcome;
    }
    if (status === 404 || status === 410) {
      return { _tag: "Gone" } satisfies Outcome;
    }
    if (status === 429 || status >= 500) {
      return {
        _tag: "Away",
        after: retryAfter(headers.get("retry-after"), yield* Clock.currentTimeMillis),
      } satisfies Outcome;
    }
    return { _tag: "Refused", status } satisfies Outcome;
  }, Effect.orDie);

  const sendOne = Effect.fnUntraced(function* (sending: Sending) {
    const { device, tries } = sending;
    const said = yield* say(sending);
    if (said === undefined) {
      return yield* ask(store.settle(sending));
    }
    const outcome = yield* push(device, said.message, said);
    switch (outcome._tag) {
      case "Sent":
        yield* ask(store.settle(sending));
        return yield* ask(store.reached(device.id));
      case "Gone":
        yield* Effect.logInfo("A browser takes no notifications any more", rowOf(device));
        return yield* ask(store.removeDevice(device.id));
      case "Refused":
        yield* Effect.logWarning("A push service refused a notification", {
          ...rowOf(device),
          status: outcome.status,
        });
        return yield* ask(store.settle(sending));
      case "Away":
        return yield* ask(store.tryLater(sending, outcome.after ?? pauseAfter(tries)));
    }
  });

  const round = Effect.gen(function* () {
    const claimed = yield* ask(store.claim(AT_ONCE, BUSY));
    yield* Effect.forEach(
      claimed,
      (sending) =>
        sendOne(sending).pipe(
          // It is tried again once nobody has it any more, and the others go out.
          Effect.catchDefect((defect) => Effect.logError("A notification was not sent", { defect })),
        ),
      { concurrency: AT_ONCE, discard: true },
    );
    return claimed.length === AT_ONCE ? 0 : Math.min(LOOK_AGAIN, (yield* ask(store.untilSending)) ?? LOOK_AGAIN);
  });

  return {
    push,
    /** Sends what waits, for as long as it goes on. `news` ends the wait for the next one. */
    work: <R>(news: Effect.Effect<unknown, never, R>) =>
      keepLooking({ round, news, broken: "Notifications were not sent", afterBroken: AFTER_FAILURE }),
  };
});
