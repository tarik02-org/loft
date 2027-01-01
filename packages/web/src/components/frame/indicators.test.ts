import { signInAgain, OFF, WELL } from "@loft/domain/ConnectionStatus";
import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import { PluginActionKind } from "@loft/domain/Access";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { ALL_ZONES } from "@loft/domain/Zones";
import { expect, it } from "vite-plus/test";

import { connectionDot, isStuck, usesUnreachable, approvalsFor } from "./indicators.ts";

it("distinguishes expired sign-ins from failing servers and ignores turned-off connections", () => {
  expect(connectionDot([{ state: WELL }, { state: OFF.state, waiting: 3 }])).toBeUndefined();
  expect(connectionDot([{ state: signInAgain("Expired") }])).toBe("warning");
  expect(
    connectionDot([{ waiting: 2 }, { state: { _tag: "Broken", says: "Unreachable", needsPerson: false, why: null } }]),
  ).toBe("error");
});

it("ignores ordinary transitions but signals a lost sandbox, a failure or a refusal", () => {
  const moving = { state: "requested", wanted: "hot", isAway: false, problem: null } as const;
  expect(isStuck(moving)).toBe(false);
  expect(isStuck({ ...moving, state: "lost" })).toBe(true);
  expect(isStuck({ ...moving, problem: "Full" })).toBe(true);
  expect(isStuck({ ...moving, queued: { to: "deleted", refused: "Busy" } })).toBe(true);
  expect(isStuck({ ...moving, isAway: true, isOff: true })).toBe(false);
});

const id = EnvironmentId.make("one");
const project = projectOf("desk", { environmentIds: [id] });
const work = { projects: [project], threads: [threadOf("desk")] };

it("only marks unreachable environments still in use by open threads here", () => {
  const environments = [{ id, name: EnvironmentName.make("office"), zones: ALL_ZONES }];
  const down = new Set([id]);
  expect(usesUnreachable(work, environments, down)).toBe(true);
  expect(usesUnreachable(work, environments, new Set())).toBe(false);
  expect(usesUnreachable(work, environments, down, "another")).toBe(false);
  expect(usesUnreachable({ ...work, threads: [threadOf("desk", { closedAt: 1 })] }, environments, down)).toBe(false);
  expect(usesUnreachable({ ...work, projects: [projectOf("desk")] }, environments, down)).toBe(false);
});

it("counts only pending confirmations of memory changes in the chosen zone", () => {
  const requests = ["memory.change", "other.change"].map((kind) => ({
    threadId: threadOf("desk").id,
    ask: { _tag: "Approval" as const, action: { kind: PluginActionKind.make(kind), target: "note", detail: "" } },
    answer: null,
  }));
  expect(approvalsFor({ ...work, requests }, "memory.change")).toBe(1);
  expect(approvalsFor({ ...work, requests }, "memory.change", "other")).toBe(0);
  expect(approvalsFor({ ...work, requests: [] }, "memory.change")).toBe(0);
});
