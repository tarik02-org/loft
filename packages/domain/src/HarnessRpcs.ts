import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { NotFound, Rejected } from "./error.ts";
import { EnvironmentUnavailable } from "./Environment.ts";
import { EnvironmentId } from "./EnvironmentId.ts";
import { Harness, HarnessFiles, HarnessKind, HarnessRepository, SaveHarness } from "./Harness.ts";
import { GivenProviderName } from "./Provider.ts";
import { TerminalId } from "./Terminal.ts";

const one = { name: GivenProviderName };

export class HarnessRpcs extends RpcGroup.make(
  Rpc.make("list", { success: Schema.Array(Harness) }),
  /** Those that can be added now. */
  Rpc.make("kinds", { success: Schema.Array(HarnessKind) }),
  /** Adds one or changes it, and asks it how it does. */
  Rpc.make("save", {
    payload: SaveHarness.fields,
    success: Harness,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Asks the program how it does. */
  Rpc.make("look", { payload: one, success: Harness, error: NotFound }),
  /** What the newest release of a repository has, for the program of one that is to run on this host. */
  Rpc.make("files", {
    payload: { environmentId: EnvironmentId, ...Struct.pick(HarnessRepository.fields, ["address", "credential"]) },
    success: HarnessFiles,
    error: Schema.Union([NotFound, Rejected]),
  }),
  /** Runs its `signIn` in a terminal that no agent has, or answers with the one where that runs already. */
  Rpc.make("signIn", {
    payload: one,
    success: TerminalId,
    error: Schema.Union([NotFound, EnvironmentUnavailable]),
  }),
  /** Ends what still runs in that terminal, and forgets what was printed there. */
  Rpc.make("endSignIn", { payload: one }),
  /** What is in its folder stays there. */
  Rpc.make("remove", { payload: one }),
).prefix("harnesses.") {}
