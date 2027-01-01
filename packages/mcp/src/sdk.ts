import * as ErrorText from "@loft/utils/ErrorText";
import { ProtocolError, SdkError, SdkErrorCode, SdkHttpError, UnauthorizedError } from "@modelcontextprotocol/client";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { JsonObject } from "./McpContent.ts";
import {
  McpError,
  McpProtocolBroken,
  McpRefused,
  McpSignInNeeded,
  McpUnreachable,
  McpUnsupported,
} from "./McpError.ts";
import { cleanLine } from "./untrusted.ts";

/** Where Effect and the official SDK meet: promises become effects, and what it throws becomes one of our errors. */

/** One of our errors on its way through the SDK, which passes on what a `fetch` threw, or wraps it as a cause. */
export class Carried extends Schema.TaggedError<Carried>()("Carried", { error: McpError }) {
  override get message(): string {
    return this.error.message;
  }
}
const isCarried = Schema.is(Carried);

const describe = (error: unknown): string => cleanLine(ErrorText.of(error));

const ofSdk = (error: SdkError): McpError => {
  const detail = describe(error);
  switch (error.code) {
    case SdkErrorCode.RequestTimeout:
      return new McpUnreachable({ reason: { _tag: "Timeout" }, detail });
    case SdkErrorCode.NotConnected:
    case SdkErrorCode.AlreadyConnected:
    case SdkErrorCode.NotInitialized:
    case SdkErrorCode.ConnectionClosed:
    case SdkErrorCode.SendFailed:
    case SdkErrorCode.EraNegotiationFailed:
      return new McpUnreachable({ reason: { _tag: "Closed" }, detail });
    case SdkErrorCode.CapabilityNotSupported:
    case SdkErrorCode.MethodNotSupportedByProtocolVersion:
      return new McpUnsupported({ detail });
    case SdkErrorCode.ClientHttpAuthentication:
      return new McpSignInNeeded({ reason: "Unauthorized", scope: null, resourceMetadataUrl: null });
    case SdkErrorCode.ClientHttpForbidden:
      return new McpSignInNeeded({ reason: "Forbidden", scope: null, resourceMetadataUrl: null });
    case SdkErrorCode.ClientHttpNotImplemented:
    case SdkErrorCode.ClientHttpFailedToOpenStream:
    case SdkErrorCode.ClientHttpFailedToTerminateSession:
      return new McpUnreachable({ reason: { _tag: "Http" }, detail });
    case SdkErrorCode.InvalidResult:
    case SdkErrorCode.UnsupportedResultType:
    case SdkErrorCode.InputRequiredRoundsExceeded:
    case SdkErrorCode.ListPaginationExceeded:
    case SdkErrorCode.ClientHttpUnexpectedContent:
      return new McpProtocolBroken({ reason: "Invalid", detail });
  }
};

const MAX_CAUSES = 5;

/** Ours if there is one among the causes: the SDK's error around it says less. */
const carriedIn = (error: unknown): McpError | undefined => {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSES && current instanceof Error; depth += 1) {
    if (isCarried(current)) {
      return current.error;
    }
    current = current instanceof ProtocolError && isCarried(current.data) ? current.data : current.cause;
  }
  return undefined;
};

/** What `fetch` throws for a connection that failed says why only in its cause. */
const networkFailure = (error: Error): McpError =>
  new McpUnreachable({
    reason: { _tag: "Network" },
    detail: error.cause instanceof Error ? describe(error.cause) : describe(error),
  });

export const mcpErrorOf = (error: unknown): McpError => {
  const carried = carriedIn(error);
  if (carried !== undefined) {
    return carried;
  }
  if (error instanceof UnauthorizedError) {
    return new McpSignInNeeded({ reason: "Unauthorized", scope: null, resourceMetadataUrl: null });
  }
  if (error instanceof ProtocolError) {
    return new McpRefused({ code: error.code, detail: describe(error) });
  }
  if (error instanceof SdkHttpError) {
    return error.status === 401 || error.status === 403
      ? ofSdk(error)
      : new McpUnreachable({ reason: { _tag: "Http" }, detail: `HTTP ${error.status}` });
  }
  if (error instanceof SdkError) {
    return error.code === SdkErrorCode.EraNegotiationFailed && error.cause instanceof Error
      ? mcpErrorOf(error.cause)
      : ofSdk(error);
  }
  if (error instanceof TypeError && error.message === "fetch failed") {
    return networkFailure(error);
  }
  // The SDK has a code for this too, but throws a plain error when a request finds the connection closed.
  if (error instanceof Error && error.message === "Not connected") {
    return new McpUnreachable({ reason: { _tag: "Closed" }, detail: "the connection is closed" });
  }
  return new McpProtocolBroken({ reason: "Invalid", detail: describe(error) });
};

/** Runs an operation of the SDK. Interrupting the fiber aborts it, which tells the server. */
export const fromSdk = <A>(run: (signal: AbortSignal) => PromiseLike<A>): Effect.Effect<A, McpError> =>
  Effect.tryPromise({ try: run, catch: mcpErrorOf });

/** Reads what the SDK gave, with functions that throw what is wrong with it. */
export const readSdk = <A>(read: () => A): Effect.Effect<A, McpError> => Effect.try({ try: read, catch: mcpErrorOf });

/** Ends as a `fetch` does whose signal is aborted, so that the SDK finds what it threw itself. */
const aborted = (signal: AbortSignal) =>
  Effect.callback<never>((resume) => {
    const abort = () => resume(Effect.die(signal.reason));
    if (signal.aborted) {
      abort();
      return undefined;
    }
    signal.addEventListener("abort", abort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", abort));
  });

/** Runs an effect for the SDK, and lets its error through. */
export const toSdk =
  <R>(services: Context.Context<R>) =>
  <A>(effect: Effect.Effect<A, McpError, R>, signal?: AbortSignal | null): Promise<A> => {
    const carrying = Effect.catchTag(
      effect,
      ["McpUnreachable", "McpSignInNeeded", "McpProtocolBroken", "McpRefused", "McpUnsupported", "McpStoreFailed"],
      (error) => Effect.fail(new Carried({ error })),
    );
    return Effect.runPromiseWith(services)(
      signal instanceof AbortSignal ? Effect.raceFirst(carrying, aborted(signal)) : carrying,
    );
  };

const isJson = Schema.is(Schema.Json);
const isJsonObject = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** The SDK types what it did not look into as `unknown`; it came as JSON. */
export const asJson = (value: unknown): Schema.Json => {
  if (!isJson(value)) {
    throw new Carried({ error: new McpProtocolBroken({ reason: "Invalid", detail: "a value is not JSON" }) });
  }
  return value;
};

export const asJsonObject = (value: unknown): JsonObject => {
  if (!isJsonObject(value)) {
    throw new Carried({ error: new McpProtocolBroken({ reason: "Invalid", detail: "a value is not a JSON object" }) });
  }
  return value;
};
