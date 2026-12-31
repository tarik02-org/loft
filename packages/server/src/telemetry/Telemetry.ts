import type { AppReport, Diagnostics, TooManyReports, Wanted } from "@loft/domain/Diagnostics";
import type { SessionId } from "@loft/domain/Auth";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/**
 * What the server and the app tell of how they are. Whoever has something to say uses Effect's own logs, spans and
 * metrics, which end up here; `logEntry.ts` and `spans.ts` say what is told of them.
 */
export class Telemetry extends Context.Service<
  Telemetry,
  {
    /** How it is now, and again when that changes. */
    readonly diagnostics: Stream.Stream<Diagnostics>;
    /** Puts what the app says among what the server does, under a name of its own. */
    readonly take: (report: AppReport, session: SessionId) => Effect.Effect<Wanted, TooManyReports>;
  }
>()("@loft/server/telemetry/Telemetry") {}
