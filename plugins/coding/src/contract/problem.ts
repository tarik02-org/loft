import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Result from "effect/Result";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { ForgeProblem, isForgeProblem } from "./Forge.ts";

/** Hosts answer in this time, or somebody has to look themselves. */
const PATIENCE = Duration.seconds(30);

/** What the clients of all hosts fail with: they have the same names for the same answers. */
interface Failed {
  readonly _tag: string;
  readonly message: string;
  /** Of an answer that they have no name for. */
  readonly status?: number | undefined;
  /** Of one that was asked too much. */
  readonly retryAfter?: Duration.Duration | undefined;
}

const reasonOf = ({ _tag, status = 0 }: Failed): Exclude<ForgeProblem["reason"]["_tag"], "Changed" | "Early"> => {
  switch (_tag) {
    case "Unauthorized":
      return "SignIn";
    case "Forbidden":
      return "Forbidden";
    case "NotFound":
    case "Gone":
      return "Missing";
    case "TooManyRequests":
      return "Busy";
    case "BadRequest":
    case "Conflict":
    case "UnprocessableEntity":
    case "Locked":
      return "Refused";
    default:
      // Such as 405, with which hosts say that something cannot be merged now.
      return status >= 400 && status < 500 ? "Refused" : "Unavailable";
  }
};

/** Hosts also refuse what no token may do, and only their words tell that. */
const IS_OF_TOKEN = /\btoken\b|\bscopes?\b|not accessible by/i;

/** Says what went wrong with a host in words for people and agents. */
export const problemOf = (host: string, failed: Failed): ForgeProblem => {
  const { message, retryAfter } = failed;
  const reason = reasonOf(failed);
  const details = {
    SignIn: `${host} no longer accepts the token. Add a new one in Connections → Coding.`,
    Forbidden: IS_OF_TOKEN.test(message)
      ? `${host} doesn't allow this token to do that: ${message}`
      : `${host} refused: ${message}`,
    Missing: `${host} can't find this, or the token has no access to it.`,
    Busy: `Too many requests to ${host}. Try again in a few minutes.`,
    Refused: `${host} refused: ${message}`,
    Unavailable: `${host} gave an unexpected answer: ${message}`,
  };
  return new ForgeProblem({
    reason: { _tag: reason },
    detail: details[reason],
    ...(reason === "Busy" && retryAfter !== undefined ? { wait: Duration.toMillis(retryAfter) } : {}),
  });
};

/** As the clients call what these mean. */
const REFUSALS = new Map([
  [400, "BadRequest"],
  [401, "Unauthorized"],
  [403, "Forbidden"],
  [404, "NotFound"],
  [410, "Gone"],
  [429, "TooManyRequests"],
]);

/** Fails with what it means that a host answers so, where no client has read that. */
export const problemOfAnswer = Effect.fnUntraced(function* (
  host: string,
  { status, headers }: Pick<HttpClientResponse.HttpClientResponse, "status" | "headers">,
): Effect.fn.Return<never, ForgeProblem> {
  // Seconds, or a date.
  const after = Headers.parseRetryAfter(headers["retry-after"] ?? "");
  const now = yield* Clock.currentTimeMillis;
  return yield* problemOf(host, {
    _tag: REFUSALS.get(status) ?? "Unavailable",
    message: `status ${status}`,
    status,
    ...(Result.isSuccess(after) ? { retryAfter: Headers.retryAfterDelay(after.success, now) } : {}),
  });
});

/** The answer of a host that did what it was asked, and else what is wrong. */
export const accepted = (host: string) =>
  HttpClientResponse.matchStatus({
    "2xx": (answer) => Effect.succeed(answer),
    "3xx": (answer) => Effect.succeed(answer),
    orElse: (answer) => problemOfAnswer(host, answer),
  });

/** Waits for a host only so long, and says what went wrong, unless the adapter has said so itself. */
export const answered =
  (host: string) =>
  <A, E extends Failed, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, ForgeProblem, R> =>
    effect.pipe(
      Effect.timeout(PATIENCE),
      // BOUNDARY: Host adapters supply different error tags; normalize every host failure and timeout to the shared forge contract.
      Effect.mapError((error) => (isForgeProblem(error) ? error : problemOf(host, error))),
    );
