import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { AppReport, Diagnostics, TooManyReports, Wanted } from "./Diagnostics.ts";

/** How the server and the app are, for the person and for whoever they send telemetry to. */
export class DiagnosticsRpcs extends RpcGroup.make(
  Rpc.make("watch", { success: Diagnostics, stream: true }),
  /** Takes what the app has to say. It is in no trace, or each report would be a part of the next one. */
  Rpc.make("report", { payload: AppReport, success: Wanted, error: TooManyReports }).annotate(
    Rpc.TracingEnabled,
    "none",
  ),
).prefix("diagnostics.") {}
