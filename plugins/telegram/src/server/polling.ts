import { pauseBeforeReconnect } from "@loft/plugin-chat/contract/pauseBeforeReconnect";
import * as Pause from "@loft/utils/Pause";
import { ChatError, Transport } from "effect/chat/ChatError";
import type { NotAccepted } from "effect/chat/ChatHandler";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { PLUGIN } from "../Bot.ts";
import type { AskTelegram, BotAccount, Telegram } from "./telegram.ts";
import { unreadable, webhookOf, whoIsBot } from "./telegram.ts";
import { isConflict, sentElsewhere, troubleOf } from "./trouble.ts";
import type { Trouble } from "./trouble.ts";
import { albumsIn, HEARD, Update } from "./updates.ts";
import type { Taken } from "./updates.ts";

/** Telegram answers as soon as there is something, or after this time. */
const WAITS_SECONDS = 30;
const SILENT_AFTER = Duration.seconds(WAITS_SECONDS + 15);
/** The parts of an album come one by one. */
const ALBUM_COMES = "1 second";
const ACCOUNT_AGAIN = Duration.toMillis(Duration.hours(1));
/** It never gives up. */
const ACCEPTED_AGAIN = Pause.growing({ first: "1 second", longest: "30 seconds" });
/** So often in a row it is not only a server that has just stopped. */
const MOST_CONFLICTS = 3;

const decodeUpdates = Schema.decodeUnknownEffect(Schema.Array(Schema.Unknown));
const decodeUpdate = Schema.decodeUnknownResult(Update);
const decodeId = Schema.decodeUnknownResult(Schema.Struct({ update_id: Schema.Int }));

const silent = () =>
  new ChatError({
    platform: PLUGIN,
    op: "getUpdates",
    reason: new Transport({ retry: "retry", detail: "no_answer" }),
  });

interface PollingOptions<R> {
  readonly telegram: AskTelegram;
  /** Takes one after the other. What is not accepted is given to it again. */
  readonly take: (taken: Taken) => Effect.Effect<void, NotAccepted, R>;
  readonly isNow: (account: BotAccount) => Effect.Effect<void>;
  /** Telegram has answered. */
  readonly answered: Effect.Effect<void>;
  readonly troubled: (trouble: Trouble) => Effect.Effect<void>;
}

/** Asks Telegram for what a bot hears, again and again. Telegram keeps for a day what nobody has asked for. */
export const listenByPolling = Effect.fnUntraced(function* <R>({
  telegram: ask,
  take,
  isNow,
  answered,
  troubled,
}: PollingOptions<R>): Effect.fn.Return<never, never, R> {
  /** The first that is still to come. With it, Telegram forgets all before it. */
  let offset: number | undefined;
  let accountAt = -Infinity;
  /** At first it is only to show whether Telegram answers. */
  let isFirst = true;
  let failures = 0;

  const updates = Effect.fnUntraced(function* ({ api }: Telegram, seconds: number) {
    const answer = yield* api
      .call(
        "getUpdates",
        { ...(offset === undefined ? {} : { offset }), timeout: seconds, allowed_updates: HEARD },
        { retry: false },
      )
      .pipe(Effect.timeoutOrElse({ duration: SILENT_AFTER, orElse: silent }));
    return yield* Effect.catchTag(decodeUpdates(answer), "SchemaError", () => unreadable("getUpdates"));
  });

  const round = Effect.gen(function* () {
    const telegram = yield* ask;
    const now = yield* Clock.currentTimeMillis;
    if (now - accountAt >= ACCOUNT_AGAIN) {
      yield* isNow(yield* whoIsBot(telegram));
      accountAt = now;
    }
    let raw = yield* updates(telegram, failures > 0 || isFirst ? 0 : WAITS_SECONDS);
    isFirst = false;
    failures = 0;
    yield* answered;
    const last = decodeUpdate(raw.at(-1));
    if (Result.isSuccess(last) && last.success.message?.media_group_id !== undefined) {
      yield* Effect.sleep(ALBUM_COMES);
      raw = yield* updates(telegram, 0);
    }
    const readable = raw.flatMap((one) => {
      const update = decodeUpdate(one);
      return Result.isSuccess(update) ? [{ update: update.success, raw: one }] : [];
    });
    if (readable.length < raw.length) {
      yield* Effect.logWarning("Telegram told a bot something that Loft cannot read");
    }
    for (const taken of albumsIn(readable)) {
      // It is in the database then. Until that answers again, Telegram keeps all that comes after it.
      yield* take(taken).pipe(Effect.retry(ACCEPTED_AGAIN), Effect.orDie);
      offset = (taken.updates.at(-1)?.update_id ?? 0) + 1;
    }
    const lastId = decodeId(raw.at(-1));
    offset = Result.isSuccess(lastId) ? lastId.success.update_id + 1 : offset;
  });

  const why = Effect.fnUntraced(function* (error: ChatError) {
    if (!isConflict(error)) {
      return troubleOf(error);
    }
    const host = yield* Effect.orElseSucceed(Effect.flatMap(ask, webhookOf), () => undefined);
    return host !== undefined
      ? { problem: sentElsewhere(host), needsPerson: true }
      : {
          problem: "Another program asks Telegram for what this bot hears. Stop that, or make another bot for Loft.",
          needsPerson: failures >= MOST_CONFLICTS,
        };
  });

  for (;;) {
    const done = yield* Effect.result(round);
    if (Result.isSuccess(done)) {
      continue;
    }
    failures += 1;
    const trouble = yield* why(done.failure);
    yield* troubled(trouble);
    yield* pauseBeforeReconnect(failures, trouble.needsPerson);
  }
});
