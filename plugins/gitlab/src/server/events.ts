import type { Host, PullRequests } from "@loft/plugin-coding/contract/Adapters";
import type { AccountId, ForgeProblem, ItemRef } from "@loft/plugin-coding/contract/Forge";
import * as Cluster from "@loft/plugin/server/Cluster";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as RcMap from "effect/RcMap";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { CableBroken, CableRefused, openCable } from "./cable.ts";
import type { Frame } from "./cable.ts";
import { keyOf } from "./marks.ts";
import type { Place } from "./marks.ts";

/** For how long a server is left alone that has no live events for this token. */
const WITHOUT = Duration.toMillis(Duration.hours(1));
/** After so many times in a row it is taken for one of those, and not for one that only starts again. */
const TRIES = 6;
const LONGEST_PAUSE = Duration.toMillis(Duration.minutes(5));
const MINUTE = Duration.toMillis(Duration.minutes(1));

/** A merge tells of itself several times within a moment. */
const TOGETHER = "2 seconds";
/** As often there is a look without events. So with them one is never later, and as often it costs nothing more. */
const POLLED_EVERY = Duration.toMillis(Duration.seconds(50));
/** Each look that was not needed is saved, up to so many requests, for what happens in quick succession, as around a push. */
const SAVED = 20;
/** What it takes to read one again that was just read: without events, both changes would mostly be read together. */
const TO_READ = 4;
const JUST = 2 * POLLED_EVERY;
const IN_QUERY = 40;
const queriesFor = (count: number) => Math.max(1, Math.ceil(count / IN_QUERY));

/** Commits, comments, reviews and whatever else GitLab writes into the conversation. */
const notesOf = ({ project, merge }: Place) =>
  JsonText.of({
    channel: "Noteable::NotesChannel",
    project_id: numberOf(project),
    noteable_type: "merge_request",
    noteable_id: numberOf(merge),
  });
const graphql = (query: string) => (id: string) => JsonText.of({ channel: "GraphqlChannel", query, variables: { id } });
/** Also as a pipeline begins or ends, and as it is merged, closed or opened again. */
const statusOf = graphql(
  "subscription ($id: IssuableID!) { mergeRequestMergeStatusUpdated(issuableId: $id) { ... on MergeRequest { id } } }",
);
/** A job that fails while others still run changes nothing else. */
const jobsOf = graphql("subscription ($id: CiStageID!) { ciStageUpdated(stageId: $id) { id status } }");

const numberOf = (id: string) => Number(id.slice(id.lastIndexOf("/") + 1));
const ownOf = (place: Place) => [notesOf(place), statusOf(place.merge)];
const identifiersOf = (place: Place) => [...ownOf(place), ...place.stages.map(jobsOf)];

const Result = Schema.Struct({
  result: Schema.Struct({
    data: Schema.optionalKey(
      Schema.NullOr(
        Schema.Struct({
          ciStageUpdated: Schema.optionalKey(Schema.NullOr(Schema.Struct({ status: Schema.NullOr(Schema.String) }))),
        }),
      ),
    ),
    errors: Schema.optionalKey(Schema.Array(Schema.Struct({ message: Schema.String }))),
  }),
});
const decodeResult = Schema.decodeUnknownOption(Result);

const meaningOf = (message: unknown): "refused" | "news" | "nothing" => {
  const result = Option.getOrUndefined(decodeResult(message))?.result;
  if (result?.errors !== undefined && result.errors.length > 0) {
    return "refused";
  }
  const job = result?.data?.ciStageUpdated ?? undefined;
  return job === undefined || job.status === "FAILED" ? "news" : "nothing";
};

interface Watch {
  readonly ref: ItemRef;
  readonly signIn: Effect.Effect<Host, ForgeProblem>;
  readonly changed: Effect.Effect<void>;
}

interface Asked {
  /** Of the merge request that it is about. */
  readonly key: string;
  state: "asked" | "heard" | "refused";
}

interface Hub {
  readonly watches: Map<string, Watch>;
  readonly stir: Effect.Effect<void>;
  readonly hears: (key: string) => boolean;
  readonly read: (key: string) => Effect.Effect<void>;
}

const placeKey = (address: string, key: string) => `${address} ${key}`;

/** Has those looked at that something happened to. */
export const makeLooks = Effect.fnUntraced(function* (look: (key: string) => Effect.Effect<void>, size: () => number) {
  const news = new Set<string>();
  const happened = yield* Queue.sliding<void>(1);

  const readAt = new Map<string, number>();
  let saved = SAVED;
  let lookedAt = (yield* Clock.currentTimeMillis) - POLLED_EVERY;

  const wasJustRead = (key: string, now: number) => {
    const before = readAt.get(key);
    return before !== undefined && now - before < JUST;
  };

  /** Looks if it is time or there is enough saved, and answers how long to wait otherwise. */
  const turn = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const keys = [...news];
    const queries = queriesFor(size());
    const passed = (now - lookedAt) / POLLED_EVERY;
    const again = keys.filter((key) => wasJustRead(key, now)).length;
    if (passed < 1 && saved < queries + TO_READ * again) {
      return Math.ceil((1 - passed) * POLLED_EVERY);
    }
    saved = Math.min(SAVED, passed < 1 ? saved - queries : saved + Math.floor(passed - 1) * queries);
    lookedAt = now;
    news.clear();
    yield* Effect.forEach(keys, look, { discard: true });
    return 0;
  });

  return {
    add: (key: string) =>
      Effect.suspend(() => {
        news.add(key);
        return Queue.offer(happened, undefined);
      }),
    /** A look has found something new, and read it. */
    read: (key: string) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        if (wasJustRead(key, now)) {
          saved = Math.max(0, saved - TO_READ);
        }
        readAt.set(key, now);
      }),
    run: Effect.gen(function* () {
      for (;;) {
        yield* Queue.take(happened);
        yield* Effect.sleep(TOGETHER);
        while (news.size > 0) {
          yield* Effect.sleep(yield* turn);
        }
      }
    }),
  };
});

/** One socket for each account, which tells of all merge requests that threads wait for with it. */
export const makeEvents = Effect.fn("makeGitLabEvents")(function* () {
  const singleton = yield* Cluster.singletons;
  const hubs = new Map<AccountId, Hub>();
  /** By the address of the server, and what it is called there. */
  const places = new Map<string, Place>();
  /** Accounts that were refused, with the token that was, and until when they are left alone. */
  const refused = new Map<AccountId, { readonly token: string; readonly until: number }>();

  const makeHub = Effect.fnUntraced(function* (id: AccountId) {
    const watches = new Map<string, Watch>();
    const stirred = yield* Queue.sliding<void>(1);
    const looks = yield* makeLooks(
      (key) => watches.get(key)?.changed ?? Effect.void,
      () => watches.size,
    );
    /** By what was asked for on the socket that is open. */
    const asked = new Map<string, Asked>();
    let address = "";

    const placeOf = (key: string) => places.get(placeKey(address, key));
    const hears = (key: string) => {
      const place = placeOf(key);
      return place !== undefined && identifiersOf(place).every((one) => asked.get(one)?.state === "heard");
    };

    const take = Effect.fnUntraced(function* (frame: Frame) {
      switch (frame.type) {
        case "welcome":
        case "ping":
          return;
        case "disconnect":
          return yield* frame.reconnect === false
            ? new CableRefused({ detail: "GitLab does not take this token for live events" })
            : new CableBroken({ detail: frame.reason ?? "GitLab ended it" });
        case "confirm_subscription":
        case "reject_subscription":
        case "message": {
          const one = asked.get(frame.identifier);
          if (one === undefined || one.state === "refused") {
            return;
          }
          const means = frame.type === "message" ? meaningOf(frame.message) : "nothing";
          if (means === "refused" || frame.type === "reject_subscription") {
            one.state = "refused";
            yield* Effect.logInfo("GitLab does not tell of this", { accountId: id, what: frame.identifier });
          } else if (frame.type === "confirm_subscription") {
            one.state = "heard";
            // Nothing says what happened before. Stages are known from a look that has just been.
            const place = placeOf(one.key);
            const own = place === undefined ? [] : ownOf(place);
            yield* own.includes(frame.identifier) && own.every((other) => asked.get(other)?.state === "heard")
              ? looks.add(one.key)
              : Effect.void;
          } else if (means === "news") {
            yield* looks.add(one.key);
          }
        }
      }
    });

    const session = Effect.fnUntraced(function* (host: Host, signIn: Watch["signIn"]) {
      yield* Effect.addFinalizer(() => Effect.sync(() => asked.clear()));
      address = host.address;
      const cable = yield* openCable(host);
      const unknown = new Set<string>();

      const hear = cable.frames.pipe(
        Effect.flatMap((frames) => Effect.forEach(frames, take, { discard: true })),
        Effect.forever,
      );
      const ask = Effect.gen(function* () {
        const wanted = new Map<string, string>();
        for (const key of watches.keys()) {
          const place = placeOf(key);
          for (const identifier of place === undefined ? [] : identifiersOf(place)) {
            wanted.set(identifier, key);
          }
          // A look teaches it.
          if (place === undefined && !unknown.has(key)) {
            unknown.add(key);
            yield* looks.add(key);
          }
        }
        for (const identifier of [...asked.keys()].filter((one) => !wanted.has(one))) {
          asked.delete(identifier);
          yield* cable.unsubscribe(identifier);
        }
        for (const [identifier, key] of wanted) {
          if (!asked.has(identifier)) {
            asked.set(identifier, { key, state: "asked" });
            yield* cable.subscribe(identifier);
          }
        }
        yield* Queue.take(stirred);
      }).pipe(Effect.forever);

      // GitLab takes nothing before it has said that it knows who it is.
      let isWelcome = false;
      while (!isWelcome) {
        const frames = yield* cable.frames;
        yield* Effect.forEach(frames, take, { discard: true });
        isWelcome = frames.some(({ type }) => type === "welcome");
      }
      return yield* Effect.raceAllFirst([hear, ask, otherToken(host, signIn)]);
    }, Effect.scoped);

    const run = Effect.gen(function* () {
      let failures = 0;
      for (;;) {
        const [watch] = watches.values();
        if (watch === undefined) {
          yield* Queue.take(stirred);
          continue;
        }
        const host = yield* Effect.option(watch.signIn);
        if (Option.isNone(host)) {
          yield* Effect.sleep(MINUTE);
          continue;
        }

        const since = yield* Clock.currentTimeMillis;
        const refusal = refused.get(id);
        const token = Redacted.value(host.value.token);
        if (refusal?.token === token && refusal.until > since) {
          yield* Effect.timeoutOption(otherToken(host.value, watch.signIn), refusal.until - since);
          continue;
        }

        const ended = yield* Effect.result(session(host.value, watch.signIn));
        if (ended._tag === "Success") {
          continue;
        }
        const { _tag, detail } = ended.failure;
        failures = (yield* Clock.currentTimeMillis) - since > MINUTE ? 1 : failures + 1;
        if (_tag === "CableRefused" || failures >= TRIES) {
          yield* Effect.logInfo("GitLab has no live events for this account, which goes on without them", {
            accountId: id,
            detail,
          });
          refused.set(id, { token, until: (yield* Clock.currentTimeMillis) + WITHOUT });
          // One more try tells then.
          failures = TRIES - 1;
        } else {
          yield* Effect.logDebug("Live events of GitLab broke off", { accountId: id, detail });
          const shortest = _tag === "CableUnopened" ? MINUTE : 1000;
          const pause = Math.min(Math.max(1000 * 4 ** (failures - 1), shortest), LONGEST_PAUSE);
          yield* Effect.sleep(yield* Random.nextBetween(pause, 2 * pause));
        }
      }
    });

    yield* singleton(`LoftGitLab:${id}`, Effect.raceFirst(run, looks.run)).pipe(Effect.forkScoped);
    const hub: Hub = { watches, stir: Effect.asVoid(Queue.offer(stirred, undefined)), hears, read: looks.read };
    yield* Effect.acquireRelease(
      Effect.sync(() => hubs.set(id, hub)),
      () => Effect.sync(() => hubs.delete(id)),
    );
    return hub;
  });

  // What is waited for next with the account mostly comes soon.
  const open = yield* RcMap.make({ lookup: makeHub, idleTimeToLive: "1 minute" });

  const listen: NonNullable<PullRequests["listen"]> = Effect.fn("GitLab.listen")(function* (ref, signIn, changed) {
    const { watches, stir } = yield* RcMap.get(open, ref.accountId);
    const key = keyOf(ref.repository, ref.number);
    yield* Effect.acquireRelease(
      Effect.andThen(
        Effect.sync(() => watches.set(key, { ref, signIn, changed })),
        stir,
      ),
      () =>
        Effect.andThen(
          Effect.sync(() => watches.delete(key)),
          stir,
        ),
    );
    return yield* Effect.never;
  }, Effect.scoped);

  return {
    listen,
    hears: ({ accountId, repository, number }: ItemRef) =>
      Effect.sync(() => hubs.get(accountId)?.hears(keyOf(repository, number)) ?? false),
    /** A look has read a merge request, which costs more than asking whether there is something new. */
    read: ({ repository, number }: Pick<ItemRef, "repository" | "number">) =>
      Effect.suspend(() => {
        const key = keyOf(repository, number);
        return Effect.forEach(hubs.values(), ({ watches, read }) => (watches.has(key) ? read(key) : Effect.void), {
          discard: true,
        });
      }),
    /** What a query has said besides of a merge request on a server. */
    learn: (server: string, { repository, number }: Pick<ItemRef, "repository" | "number">, place: Place) =>
      Effect.suspend(() => {
        const key = placeKey(server, keyOf(repository, number));
        const before = places.get(key);
        places.set(key, place);
        return before !== undefined && JsonText.of(before) === JsonText.of(place)
          ? Effect.void
          : Effect.forEach(hubs.values(), ({ stir }) => stir, { discard: true });
      }),
  };
});

/** Ends once the account has another token: GitLab says nothing more on a socket whose token is over, and not that. */
const otherToken = ({ token }: Host, signIn: Watch["signIn"]) =>
  Effect.option(signIn).pipe(
    Effect.delay(MINUTE),
    Effect.repeat({
      while: (now) => Option.isNone(now) || Redacted.value(now.value.token) === Redacted.value(token),
    }),
    Effect.asVoid,
  );
