import type * as Domain from "@loft/domain/Auth";
import type { Rejected } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

/** Where programs outside find Loft as an MCP server: all that tokens of OAuth are for. */
export const MCP_PATH = "/mcp";
/** Where the program `loft` asks what a person does from their own computer. A token of it is good there and below. */
export const OWN_PATH = "/api/cli";
/** The page of the app on which a person agrees. */
export const AGREE_PATH = "/authorize";

/** By its name in the protocol. */
export const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";

/** What the protocol calls what went wrong. Whoever reads it is a program. */
export interface TokenRefused {
  readonly _tag: "TokenRefused";
  readonly error:
    | "access_denied"
    | "authorization_pending"
    | "expired_token"
    | "invalid_grant"
    | "invalid_request"
    | "invalid_target"
    | "unsupported_grant_type";
}

export interface IssuedTokens {
  readonly _tag: "IssuedTokens";
  readonly access: Redacted.Redacted;
  readonly refresh: Redacted.Redacted;
  /** In seconds. */
  readonly lasts: number;
  readonly isReadOnly: boolean;
}

/** What a program needs that waits to be let in, by the names of RFC 8628 for a device. */
export interface Waits {
  /** It alone knows it. */
  readonly secret: Redacted.Redacted;
  /** It shows it to the person. */
  readonly code: string;
  /** In seconds. */
  readonly lasts: number;
}

export interface NewProgram {
  readonly name: string;
  readonly redirectUris: ReadonlyArray<string>;
}

/**
 * Lets programs sign in by OAuth 2.1: public clients with PKCE, for the one resource that Loft is. Anybody may register
 * one, and it gets nothing by that: only a person who is signed in gives an access, on a page of the app.
 */
export class ProgramSignIns extends Context.Service<
  ProgramSignIns,
  {
    /**
     * An ID that has all of it in itself, sealed: nothing is kept of a program that nobody has agreed to, so strangers
     * can fill nothing. Without one the addresses are none that a browser may be sent to.
     */
    readonly register: (program: NewProgram) => Effect.Effect<string | undefined>;
    /** What a program asks for with an address of `AGREE_PATH`, by its query, on the page of this origin. */
    readonly look: (query: string, origin: string) => Effect.Effect<Domain.AskingProgram, Rejected>;
    /** Gives it an access, and answers with where the browser goes back to. */
    readonly agree: (given: Domain.GiveAccess, origin: string) => Effect.Effect<string, Rejected>;
    /**
     * Has the program `loft` wait where no browser is, until a person who sees the same code has let it in. Nothing if it
     * asks for something else, or if too many wait. `address` is that of this Loft for programs.
     */
    readonly wait: (
      asks: { readonly clientId: string; readonly resource: string },
      address: string,
    ) => Effect.Effect<Waits | undefined>;
    readonly waiting: Effect.Effect<ReadonlyArray<Domain.WaitingProgram>>;
    readonly letIn: (given: Domain.LetIn) => Effect.Effect<void, Rejected>;
    readonly refuse: (code: string) => Effect.Effect<void>;
    /** Tokens for a code, or for the token that renews: each is good for once, and who brings one again ends it all. */
    readonly exchange: (form: URLSearchParams) => Effect.Effect<IssuedTokens | TokenRefused>;
    /** Ends the access that a token is of, for the program that has it. One that is not known is over already. */
    readonly revoke: (form: URLSearchParams) => Effect.Effect<void>;
  }
>()("@loft/server/auth/ProgramSignIns") {}
