import { taggedReason } from "@loft/utils/Reason";
import * as Schema from "effect/Schema";

/**
 * The server cannot be used now. Connecting anew may help, except when it is `Blocked`: its address, or one it sent us
 * to, is in a private network and nobody allowed that. When it is `Ended`, the server forgot the session, as after its
 * own restart, and did not take the request: it can be made again on a new connection. `Off` and `Asleep` are said by
 * whoever keeps the servers, of one that nobody is to reach now, and of one that is where nothing runs now.
 */
export class McpUnreachable extends Schema.TaggedError<McpUnreachable>()("McpUnreachable", {
  reason: Schema.Union([
    taggedReason("Network"),
    taggedReason("Blocked"),
    taggedReason("Closed"),
    taggedReason("Ended"),
    taggedReason("Timeout"),
    taggedReason("Http"),
    taggedReason("Off"),
    taggedReason("Asleep"),
  ]),
  detail: Schema.String,
}) {
  override get message(): string {
    return `The MCP server is unreachable: ${this.detail}`;
  }
}

/** A person has to sign in, or to sign in again with more scopes. `startSignIn` takes what is here. */
export class McpSignInNeeded extends Schema.TaggedError<McpSignInNeeded>()("McpSignInNeeded", {
  /** `Scope` when the sign-in there is was accepted but does not reach far enough, `Forbidden` when none would do. */
  reason: Schema.Literals(["Unauthorized", "Scope", "Forbidden"]),
  scope: Schema.NullOr(Schema.String),
  resourceMetadataUrl: Schema.NullOr(Schema.String),
}) {
  override get message(): string {
    switch (this.reason) {
      case "Unauthorized":
        return "The MCP server asks to sign in";
      case "Scope":
        return `The MCP server asks for more access${this.scope === null ? "" : `: ${this.scope}`}`;
      case "Forbidden":
        return "The MCP server denies access";
    }
  }
}

/** The server said something the protocol does not allow, or more than we take. */
export class McpProtocolBroken extends Schema.TaggedError<McpProtocolBroken>()("McpProtocolBroken", {
  reason: Schema.Literals(["Invalid", "TooLarge"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return `The MCP server broke the protocol: ${this.detail}`;
  }
}

/** The server understood the request and answered with an error, such as for a tool it does not have. */
export class McpRefused extends Schema.TaggedError<McpRefused>()("McpRefused", {
  code: Schema.Finite,
  detail: Schema.String,
}) {
  override get message(): string {
    return `The MCP server refused: ${this.detail}`;
  }
}

/** The server does not offer this part of the protocol. */
export class McpUnsupported extends Schema.TaggedError<McpUnsupported>()("McpUnsupported", {
  detail: Schema.String,
}) {
  override get message(): string {
    return `The MCP server does not support this: ${this.detail}`;
  }
}

/** The caller's own store of tokens or subscriptions failed. */
export class McpStoreFailed extends Schema.TaggedError<McpStoreFailed>()("McpStoreFailed", {
  detail: Schema.String,
}) {
  override get message(): string {
    return `The store failed: ${this.detail}`;
  }
}

export const McpError = Schema.Union([
  McpUnreachable,
  McpSignInNeeded,
  McpProtocolBroken,
  McpRefused,
  McpUnsupported,
  McpStoreFailed,
]);
export type McpError = typeof McpError.Type;
