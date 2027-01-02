import { DiagnosticsRpcs } from "@loft/domain/DiagnosticsRpcs";
import * as Effect from "effect/Effect";

import { Caller } from "../auth/Auth.ts";
import { SignedIn } from "../http/SignedIn.ts";
import { makeAppTraces } from "../http/appTraces.ts";
import { Telemetry } from "./Telemetry.ts";

export const diagnosticsRpcs = DiagnosticsRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const { diagnostics, take } = yield* Telemetry;
    const named = yield* makeAppTraces();
    return DiagnosticsRpcs.of({
      "diagnostics.watch": () => diagnostics,
      "diagnostics.report": Effect.fnUntraced(function* (report) {
        const { identity } = yield* Caller;
        // A script has nothing to say of the app.
        return identity?._tag === "Session" ? yield* take(yield* named(report), identity.id) : { spans: false };
      }),
    });
  }),
);
