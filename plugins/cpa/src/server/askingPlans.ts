import type { KnownBefore, UsageLimit } from "@loft/plugin-usage/contract/Limits";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import type { Plan } from "./accounts.ts";

/** For each account, as others are asked beside it. */
const TIME_TO_ANSWER = "10 seconds";
/** Where a maker was asked too often and does not say how long to wait. */
const PAUSE = Duration.minutes(5);

/** What the maker has answered, which CLIProxyAPI passes on whatever it is. */
const Passed = Schema.Struct({
  status_code: Schema.Int,
  header: Schema.optionalKey(Schema.NullOr(Schema.Record(Schema.String, Schema.Array(Schema.String)))),
  body: Schema.String,
});
const decodePassed = HttpClientResponse.schemaBodyJson(Passed);

/** What came of asking for the limits of an account. */
type Answer =
  | { readonly _tag: "Limits"; readonly limits: ReadonlyArray<UsageLimit> }
  | { readonly _tag: "SignedOut" }
  /** `who` it was that was asked. */
  | { readonly _tag: "TooOften"; readonly who: string; readonly retryAfter: Option.Option<Headers.RetryAfter> }
  /** An older CLIProxyAPI cannot send a request on. */
  | { readonly _tag: "NoWay" }
  /** `why` is for the log. */
  | { readonly _tag: "Failed"; readonly why: string };
const failed = (why: string): Answer => ({ _tag: "Failed", why });

const tooOften = (who: string, headers: Headers.Headers): Answer => ({
  _tag: "TooOften",
  who,
  retryAfter: Option.fromUndefinedOr(headers["retry-after"]).pipe(
    Option.flatMap((said) => Result.getSuccess(Headers.parseRetryAfter(said))),
  ),
});

const answerOf = ({ status_code, header, body }: typeof Passed.Type, { name, question, models }: Plan): Answer =>
  Match.value(status_code).pipe(
    Match.withReturnType<Answer>(),
    Match.when(200, () =>
      Option.match(question.read(body, models), {
        onNone: () => failed("The form of the answer is not known"),
        onSome: (limits): Answer => ({ _tag: "Limits", limits }),
      }),
    ),
    Match.when(401, () => ({ _tag: "SignedOut" })),
    Match.when(429, () => tooOften(name, Headers.fromInput(header ?? undefined))),
    Match.orElse((status) => failed(`Status ${status}`)),
  );

/** Why an account did not say its limits as it was asked last. */
interface Trouble {
  /** For a person, where they can do something. */
  readonly problem: string;
  readonly at: number;
  /** Until when it is not asked again. */
  readonly until: number;
}

/** Asks the makers of plans for limits, each with the sign-in of one account, which only CLIProxyAPI has. */
export const makeAskingPlans = Effect.fn("makeAskingPlans")(function* () {
  const http = yield* HttpClient.HttpClient;
  const troubles = new Map<string, Trouble>();

  /** `url` is where CLIProxyAPI sends a request on. */
  const ask = (url: string, token: Redacted.Redacted, index: string, plan: Plan): Effect.Effect<Answer> =>
    http
      .execute(
        HttpClientRequest.post(url).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.bodyJsonUnsafe({
            auth_index: index,
            method: "GET",
            url: plan.question.url,
            header: {
              ...plan.question.headers,
              Authorization: "Bearer $TOKEN$",
              "Chatgpt-Account-Id": plan.account.id_token?.chatgpt_account_id,
            },
          }),
        ),
      )
      .pipe(
        Effect.flatMap(
          HttpClientResponse.matchStatus({
            200: (response) => Effect.map(decodePassed(response), (passed) => answerOf(passed, plan)),
            404: () => Effect.succeed<Answer>({ _tag: "NoWay" }),
            429: ({ headers }) => Effect.succeed(tooOften("CLIProxyAPI", headers)),
            orElse: ({ status }) => Effect.succeed(failed(`CLIProxyAPI answered with status ${status}`)),
          }),
        ),
        Effect.timeout(TIME_TO_ANSWER),
        // An error may have parts of the answer in it, and so an address of somebody.
        Effect.catchTag(["HttpClientError", "TimeoutError", "SchemaError"], ({ _tag }) => Effect.succeed(failed(_tag))),
      );

  /** The limits of an account: as they are now if what is known is old, and else the newest that is known. */
  return Effect.fnUntraced(function* (
    plan: Plan,
    { provider, url, token }: { readonly provider: string; readonly url: string; readonly token: Redacted.Redacted },
    starts: boolean,
    { limits: known, oldBefore }: KnownBefore,
  ): Effect.fn.Return<ReadonlyArray<UsageLimit>> {
    const { auth_index: index } = plan.account;
    const key = [provider, plan.name, index].join("\n");
    const newest = index === undefined ? plan.newestUnasked(known) : plan.newest(known);
    const told = (limits: ReadonlyArray<UsageLimit>): ReadonlyArray<UsageLimit> => {
      const trouble = troubles.get(key);
      const all = limits.length === 0 ? [plan.unknown] : limits;
      // A request that went through since shows that it is over.
      return trouble === undefined || (plan.heardAt ?? 0) > trouble.at
        ? all
        : all.map((limit) => Object.assign({}, limit, { problem: trouble.problem }));
    };

    const now = yield* Clock.currentTimeMillis;
    const isOld = newest.length === 0 || newest.some(({ heardAt = 0 }) => heardAt < oldBefore);
    if (!starts || !isOld || index === undefined || now < (troubles.get(key)?.until ?? 0)) {
      return told(newest);
    }

    const answer = yield* ask(url, token, index, plan);
    const at = yield* Clock.currentTimeMillis;
    troubles.delete(key);
    const without = Effect.fnUntraced(function* (why: string, trouble?: Omit<Trouble, "at">) {
      if (trouble !== undefined) {
        troubles.set(key, { ...trouble, at });
      }
      yield* Effect.logInfo("An account behind a CLIProxyAPI did not say its limits", {
        provider,
        plan: plan.name,
        why,
      });
      return told(newest);
    });
    return yield* Match.valueTags(answer, {
      Limits: ({ limits }) => Effect.succeed(told(plan.named(limits, at))),
      SignedOut: () =>
        without("Signed out", {
          problem: `${plan.name} didn't accept the sign-in of this account. If that stays, sign in again in CLIProxyAPI.`,
          until: at,
        }),
      TooOften: ({ who, retryAfter }) => {
        const wait = retryAfter.pipe(
          Option.map((after) => Headers.retryAfterDelay(after, at)),
          Option.filter(Duration.isPositive),
          Option.getOrElse(() => PAUSE),
        );
        return without("Asked too often", {
          problem: `${who} was asked too often for the limits of this account. Check again later.`,
          until: at + Duration.toMillis(wait),
        });
      },
      NoWay: () => Effect.succeed(told(plan.newestUnasked(known))),
      Failed: ({ why }) => without(why),
    });
  });
});
