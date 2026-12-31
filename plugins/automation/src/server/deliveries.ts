import * as Metric from "effect/Metric";

import type { Run } from "../Automation.ts";

// The same as Loft has for events, `server/src/telemetry/deliveries.ts`: they are looked at together.
const deliveries = Metric.counter("loft.deliveries", {
  description: "Messages that threads got without a person, or did not get",
  incremental: true,
});

/** Counts what an automation has come to. */
export const delivered = (outcome: Run["state"]) =>
  Metric.update(deliveries.pipe(Metric.withAttributes({ kind: "automation", outcome })), 1);
