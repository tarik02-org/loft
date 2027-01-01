import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";

import { auditCompat, encodeAuditReportJson, formatAuditReport } from "./CompatAudit.ts";

const ROOT = new URL("../../..", import.meta.url).pathname;

Effect.gen(function* () {
  const report = yield* auditCompat(ROOT);
  const asJson = process.argv.includes("--json");
  if (asJson) {
    yield* Console.log(yield* encodeAuditReportJson(report));
    return;
  }

  const todayMs = yield* Clock.currentTimeMillis;
  yield* Console.log(formatAuditReport(report, todayMs));
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
