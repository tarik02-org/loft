import type { Host, PullRequests } from "@loft/plugin-coding/contract/Adapters";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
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

type Listen = NonNullable<PullRequests["listen"]>;

/** GitHub.com only. A refusal of the preview says nothing about ordinary API access. */
export const makeListener = (client: HttpClient.HttpClient): Listen => {
  const http = HttpClient.withScope(client);
  const without = new Map<string, number>();
  const creating = Semaphore.makeUnsafe(1);

  return Effect.fn("GitHub.listen")(function* ({ accountId, repository, number }, signIn, changed) {
    const repo = `${accountId}/${repository.toLowerCase()}`;
    const create = HttpClientRequest.post(SUBSCRIPTIONS).pipe(
      HttpClientRequest.bodyJsonUnsafe({
        resource_url: UrlPath.make`https://github.com/${UrlPath.segments(repository)}/pull/${number}`,
        event_types: EVENTS,
      }),
    );

    const until = () => Math.max(without.get(accountId) ?? 0, without.get(repo) ?? 0);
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
        without.set(key ?? repo, now + Duration.toMillis(Headers.retryAfterDelay(after.success, now)));
      } else if (key !== undefined) {
        without.set(key, now + WITHOUT);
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
          Effect.catch(() => Effect.logDebug("GitHub subscription left to expire")),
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
    return yield* Effect.gen(function* () {
      const result = yield* Effect.result(session);
      yield* Effect.sleep(Math.max(retry, until() - (yield* Clock.currentTimeMillis)));
      retry = result._tag === "Success" ? 10_000 : Math.min(retry * 2, 300_000);
    }).pipe(Effect.forever);
  });
};
