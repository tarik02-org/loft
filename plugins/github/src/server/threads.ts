import { Query } from "@distilled.cloud/core/query";
import { GitHub } from "@distilled.cloud/github/GraphQL";
import { Exhausted } from "@loft/plugin-coding/contract/Adapters";
import type { ItemAt } from "@loft/plugin-coding/contract/Adapters";
import { ForgeProblem } from "@loft/plugin-coding/contract/Forge";
import * as JsonText from "@loft/utils/JsonText";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { LRUCache } from "lru-cache";

import type { Quota } from "./quota.ts";

/** What only GraphQL says of the discussions about code. */
export interface Thread {
  readonly first: number | null | undefined;
  readonly isResolved: boolean;
  readonly isOutdated: boolean;
  readonly line: number | null;
}
const readThreads = Query.fn((at: { readonly owner: string; readonly name: string; readonly number: number }) =>
  GitHub.repository({ owner: at.owner, name: at.name })
    .pullRequest({ number: at.number })
    .reviewThreads({ first: 100 })
    .pipe(
      Query.map((thread) => ({
        id: thread.id,
        isResolved: thread.isResolved,
        isOutdated: thread.isOutdated,
        line: thread.line,
        comments: thread.comments({ first: 1 }).pipe(Query.map((comment) => comment.databaseId)),
      })),
    ),
);

const settle = Query.fn((threadId: string) =>
  GitHub.resolveReviewThread({ input: { threadId } }).pipe(Query.map((done) => done.clientMutationId)),
);
const reopen = Query.fn((threadId: string) =>
  GitHub.unresolveReviewThread({ input: { threadId } }).pipe(Query.map((done) => done.clientMutationId)),
);

/** For how long people and agents are told of threads as they were, while nothing else has changed. */
const HOLDS = Duration.toMillis(Duration.seconds(45));
/** Of how many pull requests they are kept. */
const MOST = 500;
/** What GitHub asks for where it gives no time. */
const MINUTE = Duration.minutes(1);

export interface Wanted {
  /** Says what else is known of the pull request: with another one, threads are asked for again. */
  readonly mark: string;
  readonly isLook: boolean;
}

interface Kept {
  readonly mark: string;
  readonly at: number;
  readonly threads: ReadonlyArray<Thread>;
}

const keyOf = ({ address, repository, number, token }: ItemAt) =>
  JsonText.of([Redacted.value(token), address, repository, number]);
const askedOf = ({ repository, number }: ItemAt) => {
  const [owner = "", ...name] = repository.split("/");
  return { owner, name: name.join("/"), number };
};

export const makeThreads = (quota: Quota) => {
  const kept = new LRUCache<string, Kept>({ max: MOST });

  /** Reads threads, each time with a request that counts, as GraphQL cannot be asked whether something has changed. */
  const read = Effect.fn("GitHub.threads")(function* (at: ItemAt, { mark, isLook }: Wanted) {
    const now = yield* Clock.currentTimeMillis;
    const key = keyOf(at);
    const before = kept.get(key);
    // Nothing that a look tells of depends on whether they are resolved.
    if (before?.mark === mark && (isLook || now - before.at < HOLDS)) {
      return before.threads;
    }
    // Some tokens may read the rest, and not this. Without it, all look as if they were not resolved.
    const instead = before?.threads ?? [];
    if (yield* quota.isSpent("graphql", at.token)) {
      return instead;
    }
    const threads = yield* readThreads(askedOf(at)).pipe(
      Effect.map((found) =>
        (found ?? []).map(({ comments: [first], isResolved, isOutdated, line }): Thread => ({
          first,
          isResolved,
          isOutdated,
          line,
        })),
      ),
      Effect.tapErrorTag("GraphQLTransportError", ({ status, retryAfter, message }) =>
        // It is refused for what was asked of the REST API too.
        (status === 403 || status === 429) && (retryAfter !== undefined || /rate limit/i.test(message))
          ? Effect.flatMap(Exhausted, (tell) =>
              tell(now + Duration.toMillis(retryAfter === undefined ? MINUTE : Duration.seconds(retryAfter))),
            )
          : Effect.void,
      ),
      Effect.orElseSucceed(() => instead),
    );
    kept.set(key, { mark, at: now, threads });
    return threads;
  });

  /** The REST API has no such thing, and knows a thread only by its first comment. */
  const resolve = Effect.fn("GitHub.resolve")(function* (at: ItemAt, first: number, isResolved: boolean) {
    const threads = (yield* readThreads(askedOf(at))) ?? [];
    const thread = threads.find(({ comments: [comment] }) => comment === first);
    if (thread === undefined) {
      return yield* new ForgeProblem({ reason: { _tag: "Missing" }, detail: "GitHub has no such thread any more" });
    }
    yield* (isResolved ? settle : reopen)(thread.id);
    kept.delete(keyOf(at));
    return undefined;
  });

  return { read, resolve };
};
