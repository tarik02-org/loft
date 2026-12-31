import { TITLE_BAR } from "./channels.ts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { connectionProblem, ServerProblem } from "./ServerProblem.ts";

const Health = Schema.fromJsonString(Schema.Struct({ status: Schema.Literals(["ready", "unavailable"]) }));
const decodeHealth = Schema.decodeUnknownOption(Health);

/** The server itself waits three seconds for its database. */
const PATIENCE = Duration.seconds(10);

/** Whether the app of a server keeps clear of the buttons of a window without a frame. */
export const keepsClear = Effect.fn("keepsClear")(
  function* (origin: string): Effect.fn.Return<boolean, HttpClientError.HttpClientError, HttpClient.HttpClient> {
    const { text } = yield* HttpClient.get(origin);
    return (yield* text).includes(`<meta name="${TITLE_BAR}"`);
  },
  Effect.timeout(PATIENCE),
  // It has a frame then, and the app itself tells the shell better.
  Effect.orElseSucceed(() => false),
);

/** Asks a server whether it is Loft, and ready. */
export const checkServer = Effect.fn("checkServer")(
  function* (origin: string): Effect.fn.Return<void, ServerProblem, HttpClient.HttpClient> {
    const { response, text } = yield* HttpClient.get(`${origin}/api/health`).pipe(
      Effect.flatMap((answer) => Effect.map(answer.text, (body) => ({ response: answer, text: body }))),
      Effect.mapError(({ reason }) => connectionProblem(String("cause" in reason ? reason.cause : reason.message))),
    );
    const health = decodeHealth(text);
    if (Option.isSome(health)) {
      return health.value.status === "ready"
        ? undefined
        : yield* new ServerProblem({ reason: "notReady", detail: `HTTP ${response.status}` });
    }
    return yield* new ServerProblem({
      reason: HttpClientResponse.matchStatus(response, {
        "5xx": () => "unreachable" as const,
        orElse: () => "notLoft" as const,
      }),
      detail: `HTTP ${response.status} from /api/health`,
    });
  },
  // Another address is another server: the person would not know which one they are signed in to.
  Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error", cache: "no-store" }),
  Effect.timeoutOrElse({
    duration: PATIENCE,
    orElse: () => Effect.fail(new ServerProblem({ reason: "unreachable", detail: "No answer in ten seconds" })),
  }),
);
