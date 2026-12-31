import * as Metric from "effect/Metric";

const deliveries = Metric.counter("loft.deliveries", {
  description: "Messages that threads got without a person, or did not get",
  incremental: true,
});

/** Counts what an event has come to. Automations count theirs in the same way, `plugins/automation`. */
export const delivered = (outcome: string) =>
  Metric.update(deliveries.pipe(Metric.withAttributes({ kind: "event", outcome })), 1);
