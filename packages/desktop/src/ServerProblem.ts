import * as Schema from "effect/Schema";

const Reason = Schema.Literals([
  /** Nothing answers there, or only a proxy does. */
  "unreachable",
  "certificate",
  /** It is not the key that this server had before. */
  "anotherKey",
  /** Loft is there, and nothing encrypts the way to it. The person may say that it is well. */
  "open",
  /** Loft is there, and its database is not. */
  "notReady",
  /** The one on this computer does not run, or did not let the app in. */
  "local",
  /** Something else answers, or a Loft from before it said how it is. */
  "notLoft",
]);

/** Why a server cannot be opened, as it is told to a page. */
export const Problem = Schema.Struct({
  reason: Reason,
  /** For who looks for the cause, such as `ERR_NAME_NOT_RESOLVED`. */
  detail: Schema.String,
});
export type Problem = typeof Problem.Type;

export class ServerProblem extends Schema.TaggedError<ServerProblem>()("ServerProblem", Problem.fields) {}

/** What Chromium says when a page or a request came to nothing. */
export function connectionProblem(said: string): ServerProblem {
  const detail = /ERR_[A-Z\d_]+/.exec(said)?.[0] ?? said;
  // All that is wrong with a certificate, or with what encrypts, is the same for who looks at it.
  return new ServerProblem({ reason: /^ERR_(?:CERT|SSL)_/.test(detail) ? "certificate" : "unreachable", detail });
}

/** What the server's page answered instead of the app; nothing if that is well. */
export function pageProblem(status: number): ServerProblem | undefined {
  if (status < 400) {
    return undefined;
  }
  return new ServerProblem({ reason: status >= 500 ? "unreachable" : "notLoft", detail: `HTTP ${status}` });
}
