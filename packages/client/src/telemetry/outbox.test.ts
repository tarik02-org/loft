import type { AppLog } from "@loft/domain/Diagnostics";
import { AppReport } from "@loft/domain/Diagnostics";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { makeOutbox } from "#/telemetry/outbox.ts";

const isReport = Schema.is(AppReport);
const log = (message: string, more: Partial<AppLog> = {}): AppLog => ({
  at: 1000,
  level: "Warn",
  message,
  times: 1,
  ...more,
});

it("counts what happens again, and keeps the time of the last", () => {
  const outbox = makeOutbox();
  outbox.log(log("lost", { at: 1000 }));
  outbox.log(log("lost", { at: 3000 }));
  outbox.log(log("lost", { at: 2000, plugin: "coding" }));
  expect(outbox.take()?.logs).toEqual([
    log("lost", { at: 3000, times: 2 }),
    log("lost", { at: 2000, plugin: "coding" }),
  ]);
  expect(outbox.take()).toBeUndefined();
});

it("keeps so much and no more without a connection, and says how much was lost", () => {
  const outbox = makeOutbox();
  outbox.want(true);
  for (let count = 0; count < 5000; count += 1) {
    outbox.log(log(`message ${count}`));
    outbox.measure({ name: "longTask", milliseconds: count });
  }
  const reports = [];
  for (let report = outbox.take(); report !== undefined; report = outbox.take()) {
    expect(isReport(report)).toBe(true);
    reports.push(report);
  }
  const logs = reports.flatMap((report) => report.logs);
  expect(logs).toHaveLength(100);
  expect(logs[0]?.message).toBe("message 0");
  expect(reports.reduce((sum, { dropped }) => sum + dropped, 0)).toBe(4900);
  expect(reports.flatMap(({ measures }) => measures)).toHaveLength(200);
});

it("has what was not taken again, before what came later", () => {
  const outbox = makeOutbox();
  outbox.log(log("first"));
  const report = outbox.take();
  outbox.log(log("second"));
  if (report !== undefined) {
    outbox.putBack(report);
  }
  expect(outbox.take()?.logs.map(({ message }) => message)).toEqual(["first", "second"]);
});

it("keeps spans only for a server that wants them", () => {
  const span = { traceId: "a".repeat(32), spanId: "b".repeat(16), request: "x", at: 1, milliseconds: 1, failed: false };
  const outbox = makeOutbox();
  outbox.span(span);
  expect(outbox.take()).toBeUndefined();
  outbox.want(true);
  outbox.span(span);
  expect(outbox.take()?.spans).toEqual([span]);
});
