import type { AccountId } from "@loft/plugin-coding/contract/Forge";
import type { Host, PullRequests } from "@loft/plugin-coding/contract/Adapters";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Latch from "effect/Latch";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Sse from "effect/encoding/Sse";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

const SUBSCRIPTIONS = "https://api.github.com/event-subscriptions";
const CHECK = "com.github.pull_request.check_suite.status.changed.v1";
const EVENTS = [
  CHECK,
  "com.github.pull_request.head.changed.v1",
  "com.github.pull_request.merge_conflict.v1",
  "com.github.pull_request.review.submitted.v1",
  "com.github.pull_request.state.changed.v1",
];
const readSubscription = HttpClientResponse.schemaBodyJson(
  Schema.Struct({
    id: Schema.NonEmptyString,
    events_url: Schema.NonEmptyString,
    expires_at: Schema.DateTimeUtcFromString,
  }),
);
const ended = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ outcome: Schema.Literal("subscription_ended") })),
);
const WITHOUT = Duration.toMillis(Duration.hours(1));

const waitlist = HttpClientResponse.schemaBodyJson(
  Schema.Struct({
    message: Schema.Literal("Event subscriptions are not enabled for this account"),
  }),
);

interface Pause {
  readonly until: number;
  readonly retry?: Latch.Latch;
}

interface Watch {
  readonly accountId: AccountId;
  readonly repo: string;
  connected: boolean;
  scheduled: number;
}

/** GitHub.com only. A refusal of the preview says nothing about ordinary API access. */
export const makeEvents = (client: HttpClient.HttpClient) => {
  const http = HttpClient.withScope(client);
  const without = new Map<string, Pause>();
  const active = new Set<Watch>();
  const creating = Semaphore.makeUnsafe(1);

  const updates = Effect.fnUntraced(function* (id: AccountId) {
    const now = yield* Clock.currentTimeMillis;
    const watches = [...active].filter(({ accountId }) => accountId === id);
    const pause = without.get(id);
    const next = watches
      .filter((watch) => !watch.connected)
      .map(({ repo, scheduled }) => Math.max(scheduled, pause?.until ?? 0, without.get(repo)?.until ?? 0));
    const retryAt = Math.min(...next);
    return {
      watching: watches.length,
      streams: watches.length - next.length,
      ...(next.length > 0 && retryAt > now ? { retryAt } : {}),
      canRetry: next.length > 0 && pause?.retry !== undefined && pause.until > now,
    };
  });

  const retryEvents = Effect.fnUntraced(function* (id: AccountId) {
    const { canRetry } = yield* updates(id);
    const pause = without.get(id);
    if (canRetry && pause?.retry !== undefined) {
      without.delete(id);
      yield* pause.retry.open;
    }
  });

  const listen: NonNullable<PullRequests["listen"]> = Effect.fn("GitHub.listen")(function* (
    { accountId, repository, number },
    signIn,
    changed,
    statusChanged,
  ) {
    const repo = `${accountId}/${repository.toLowerCase()}`;
    const create = HttpClientRequest.post(SUBSCRIPTIONS).pipe(
      HttpClientRequest.bodyJsonUnsafe({
        resource_url: UrlPath.make`https://github.com/${UrlPath.segments(repository)}/pull/${number}`,
        event_types: EVENTS,
      }),
    );

    const watch = { accountId, repo, connected: false, scheduled: 0 };
    const until = () => Math.max(without.get(accountId)?.until ?? 0, without.get(repo)?.until ?? 0);
    const credentials = signIn.pipe(Effect.filterOrFail(({ address }) => address === "https://github.com"));

    const send = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest, host: Host) {
      const attempt = ({ token }: Host) =>
        http.execute(HttpClientRequest.bearerToken(request, token)).pipe(Effect.timeout("15 seconds"));
      const response = yield* HttpClientResponse.matchStatus(yield* attempt(host), {
        401: () => Effect.flatMap(credentials, attempt),
        orElse: (answer) => Effect.succeed(answer),
      });
      const now = yield* Clock.currentTimeMillis;
      const after = Headers.parseRetryAfter(response.headers["retry-after"] ?? "");
      const key = HttpClientResponse.matchStatus(response, {
        403: () => accountId,
        401: () => accountId,
        429: () => accountId,
        "4xx": () => repo,
        orElse: () => undefined,
      });
      if (after._tag === "Success") {
        without.set(key ?? repo, { until: now + Duration.toMillis(Headers.retryAfterDelay(after.success, now)) });
      } else if (key !== undefined) {
        const preview = yield* HttpClientResponse.matchStatus(response, {
          403: () => Effect.isSuccess(waitlist(response).pipe(Effect.timeout("5 seconds"))),
          orElse: () => Effect.succeed(false),
        });
        const current = without.get(key);
        if (!preview || current === undefined || current.until <= now) {
          without.set(key, { until: now + WITHOUT, ...(preview ? { retry: Latch.makeUnsafe() } : {}) });
        }
      }
      return yield* HttpClientResponse.filterStatusOk(response);
    });

    // Serialize the probes so that a single waitlist response covers all watches at startup.
    const subscribe = creating.withPermit(
      Effect.gen(function* () {
        if (until() > (yield* Clock.currentTimeMillis)) {
          return undefined;
        }
        const host = yield* credentials;
        const sub = yield* send(create, host).pipe(
          Effect.flatMap(readSubscription),
          Effect.timeout("20 seconds"),
          Effect.scoped,
        );
        const remove = HttpClientRequest.delete(UrlPath.make`${UrlPath.raw(SUBSCRIPTIONS)}/${sub.id}`);
        const release = credentials.pipe(
          Effect.orElseSucceed(() => host),
          Effect.flatMap(({ token }) => http.execute(HttpClientRequest.bearerToken(remove, token))),
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.scoped,
          Effect.interruptible,
          Effect.timeout("5 seconds"),
          Effect.catchTag(["HttpClientError", "TimeoutError"], () =>
            Effect.logDebug("GitHub subscription left to expire"),
          ),
        );
        return { ...sub, release };
      }),
    );

    const session = Effect.gen(function* () {
      const subscription = yield* Effect.acquireRelease(subscribe, (sub) => sub?.release ?? Effect.void, {
        interruptible: true,
      });
      if (subscription === undefined) {
        return;
      }
      const { events_url, expires_at } = subscription;
      if (events_url !== UrlPath.make`${UrlPath.raw(SUBSCRIPTIONS)}/${subscription.id}/events`) {
        return;
      }

      const confirmation = yield* FiberMap.make<string>();
      let last: string | undefined;
      let renew = false;
      let delay = 1000;

      const connect = Effect.gen(function* () {
        const get = HttpClientRequest.get(events_url).pipe(HttpClientRequest.setHeader("accept", "text/event-stream"));
        const response = yield* send(
          last === undefined ? get : HttpClientRequest.setHeader(get, "last-event-id", last),
          yield* credentials,
        );
        watch.connected = true;
        yield* statusChanged;
        // GitHub has no replay. Look even on a successful reconnect.
        yield* changed;
        yield* response.stream.pipe(
          Stream.timeout("45 seconds"),
          Stream.decodeText(),
          Stream.pipeThroughChannel(Sse.decode()),
          Stream.runForEachWhile(({ event, id, data }) => {
            if (event === "github.stream.end") {
              renew = ended(data)._tag === "Some";
              return Effect.succeed(false);
            }
            last = id ?? last;
            delay = 1000;
            // Coding waits for a second look before saying all checks passed.
            if (event === CHECK) {
              return FiberMap.run(confirmation, CHECK, Effect.delay(changed, "5 seconds")).pipe(
                Effect.andThen(changed),
                Effect.as(true),
              );
            }
            return EVENTS.includes(event) ? Effect.as(changed, true) : Effect.succeed(true);
          }),
        );
      }).pipe(Effect.scoped);

      const follow = Effect.gen(function* () {
        yield* Effect.ignore(connect);
        watch.connected = false;
        yield* statusChanged;
        if (renew || until() > (yield* Clock.currentTimeMillis)) {
          return false;
        }
        yield* Effect.sleep(yield* Random.nextBetween(delay, 2 * delay));
        delay = Math.min(delay * 2, 30_000);
        return true;
      }).pipe(Effect.repeat({ while: (again) => again }));

      const left = DateTime.toEpochMillis(expires_at) - (yield* Clock.currentTimeMillis);
      yield* Effect.timeoutOption(follow, Math.max(0, left - 60_000));
    }).pipe(Effect.scoped);

    let retry = 10_000;
    const run = Effect.gen(function* () {
      const result = yield* Effect.result(session);
      watch.connected = false;
      const now = yield* Clock.currentTimeMillis;
      const earliest = until();
      const wait = Math.max(retry, earliest - now);
      watch.scheduled = earliest > now ? now + wait : 0;
      const pause = without.get(accountId);
      const resume = pause !== undefined && pause.until > now ? pause.retry : undefined;
      yield* statusChanged;
      yield* resume === undefined ? Effect.sleep(wait) : Effect.timeoutOption(resume.await, wait);
      watch.scheduled = 0;
      yield* statusChanged;
      retry = result._tag === "Success" ? 10_000 : Math.min(retry * 2, 300_000);
    }).pipe(Effect.forever);

    return yield* Effect.acquireUseRelease(
      Effect.sync(() => active.add(watch)),
      () => Effect.andThen(statusChanged, run),
      () =>
        Effect.andThen(
          Effect.sync(() => active.delete(watch)),
          statusChanged,
        ),
    );
  });

  return { listen, updates, retryEvents };
};
