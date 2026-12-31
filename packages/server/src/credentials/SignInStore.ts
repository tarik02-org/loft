import type { Stored } from "@loft/database/Store";
import type { McpServerName } from "@loft/domain/McpServer";
import * as Context from "effect/Context";

/** What is signed in to: a server, or without one a service. */
export type SignInOf = "McpServer" | "Service";

export interface AddedSignIn {
  /** What comes back with the browser, and who may finish it: both only as hashes. */
  readonly stateHash: string;
  readonly holderHash: string;
  readonly mcpServer: McpServerName | null;
  readonly sealed: Uint8Array;
  readonly isFromShell: boolean;
}

/**
 * The table `sign_ins`: those on a page of somebody else that wait for the person to come back. After an hour they are not
 * there any more. What was started for an MCP server goes when that is changed or removed.
 */
export class SignInStore extends Context.Service<
  SignInStore,
  {
    readonly add: (signIn: AddedSignIn) => Stored<void>;
    /** What there is to know of one that somebody else than this holder has begun. */
    readonly ofOther: (
      of: SignInOf,
      stateHash: string,
      holderHash: string,
    ) => Stored<Pick<AddedSignIn, "isFromShell"> | undefined>;
    /** Taken in the same step as it is found, so it counts once. For any other holder it stays, and nothing is found. */
    readonly take: (
      of: SignInOf,
      stateHash: string,
      holderHash: string,
    ) => Stored<Pick<AddedSignIn, "mcpServer" | "sealed"> | undefined>;
  }
>()("@loft/server/credentials/SignInStore") {}
