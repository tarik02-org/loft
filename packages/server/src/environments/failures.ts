import { HostKeyChangedError, HostKeyUnknownError, isConnectionLost, RemoteError } from "@earendil-works/pi-env";
import { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import * as ErrorText from "@loft/utils/ErrorText";

type Named = Pick<Environment, "name">;
type Reason = EnvironmentUnavailable["reason"]["_tag"];

/** With what it came of, for the log. That is no field of it, so no app is sent it. */
export const unavailable = (
  { name }: Named,
  reason: Reason,
  detail: string,
  cause?: unknown,
): EnvironmentUnavailable => {
  const failure = new EnvironmentUnavailable({ environment: name, reason: { _tag: reason }, detail });
  return cause === undefined ? failure : Object.defineProperty(failure, "cause", { value: cause, enumerable: false });
};

/** For what goes wrong with a sentence of its own, and says all that there is to know. */
export const unreachable =
  (environment: Named) =>
  (error: { readonly message: string }): EnvironmentUnavailable =>
    unavailable(environment, "Unreachable", error.message, error);

/**
 * What ssh says of a host's key, and Pi's library after it: both only as text. The first that fits counts, as ssh
 * says of a key that has changed that it is not known, too.
 */
const HOST_KEYS: ReadonlyArray<readonly [Reason, RegExp]> = [
  ["ChangedHostKey", /REMOTE HOST IDENTIFICATION HAS CHANGED/],
  ["ChangedHostKey", /^The (?:\S+ )?host key of \S+ changed; /m],
  ["UnknownHostKey", /^No \S+ host key is known for |^Host key verification failed/m],
  ["UnknownHostKey", /^The host key of \S+ is not trusted yet/m],
];

/** Why ssh did not connect, by what it said. */
export const reasonOfSsh = (said: string): Reason =>
  HOST_KEYS.find(([, pattern]) => pattern.test(said))?.[0] ?? "Unreachable";

/** Stops the start of a connection to a machine that Loft made. Pi's library hands it on as it is. */
export class MachineClosed extends RemoteError {
  readonly why: EnvironmentUnavailable;
  constructor(why: EnvironmentUnavailable) {
    super({ code: "spawn_error", message: why.message, lost: true });
    this.why = why;
  }
}

/** After a daemon has opened, a request may already have reached it. Keep Pi's lost marker for wasCut. */
export class MachineCut extends RemoteError {
  override readonly cause: EnvironmentUnavailable;

  constructor(cause: EnvironmentUnavailable) {
    super({ code: "connection_lost", message: cause.detail, lost: true });
    this.cause = cause;
  }
}

const reasonOf = ({ target }: Pick<Environment, "target">, error: unknown): Reason => {
  if (error instanceof HostKeyChangedError) {
    return "ChangedHostKey";
  }
  if (error instanceof HostKeyUnknownError) {
    return "UnknownHostKey";
  }
  // Of a start that failed, whatever error it was, there is only the text. Others are of what runs there.
  return target._tag === "Ssh" && isConnectionLost(error) ? reasonOfSsh(ErrorText.of(error)) : "Unreachable";
};

/** What Pi's library says of what was asked over a connection that Loft closed itself, as it puts a sandbox to sleep. */
const CLOSED = "Connection closed";
export const wasClosed = (error: EnvironmentUnavailable): boolean =>
  error.cause instanceof RemoteError && !isConnectionLost(error.cause) && error.cause.message === CLOSED;

/** Whether the connection went while something was asked over it: nobody knows then whether that was done. */
export const wasCut = (error: EnvironmentUnavailable): boolean => wasClosed(error) || isConnectionLost(error.cause);

/** For what Pi's library fails with. */
export const unconnected =
  (environment: Pick<Environment, "name" | "target">) =>
  (error: unknown): EnvironmentUnavailable =>
    error instanceof MachineClosed
      ? error.why
      : unavailable(environment, reasonOf(environment, error), ErrorText.of(error), error);
