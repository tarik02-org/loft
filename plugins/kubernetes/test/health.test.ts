import { expect, it } from "@effect/vitest";

import type { JsonObject } from "../src/server/object.ts";
import type { KindOf } from "../src/server/api/discovery.ts";
import { healthOf } from "../src/server/health.ts";
import { takeObject } from "../src/server/object.ts";

const NOW = Date.parse("2027-01-01T12:00:00Z");

/** What one is taken for, and why. */
const said = (group: string, kind: string, object: JsonObject, metadata: JsonObject = {}): string => {
  const of: KindOf = {
    group,
    version: "v1",
    kind,
    plural: "",
    names: [],
    isNamespaced: true,
    verbs: new Set(),
    subresources: new Set(),
  };
  const taken = takeObject(of, { ...object, metadata: { name: "web", ...metadata } });
  const health = taken && healthOf(taken, NOW);
  return health === undefined || health._tag === "Ready" || health._tag === "Unknown"
    ? String(health?._tag)
    : `${health._tag} ${health.reason}`;
};
const condition = (type: string, status: string, reason = "Because") => ({ type, status, reason, message: "" });

const deployment = (status: JsonObject, metadata: JsonObject = { generation: 2 }) =>
  said("apps", "Deployment", { spec: { replicas: 2 }, status: { observedGeneration: 2, ...status } }, metadata);

const pod = (container: JsonObject, phase = "Running") =>
  said("", "Pod", {
    status: { phase, conditions: [condition("Ready", "False")], containerStatuses: [{ name: "web", ...container }] },
  });
const crashed = (at: string, exitCode = 1) => ({
  ready: false,
  restartCount: 4,
  state: { running: {} },
  lastState: { terminated: { exitCode, reason: "Error", finishedAt: at } },
});

const custom = (status: JsonObject, metadata?: JsonObject) => said("harbour.example", "Pier", { status }, metadata);

const release = (requested: string, handled: string) =>
  said(
    "helm.toolkit.fluxcd.io",
    "HelmRelease",
    { status: { conditions: [condition("Ready", "True")], lastHandledReconcileAt: handled } },
    { annotations: { "reconcile.fluxcd.io/requestedAt": requested } },
  );

it("takes a rollout for over only once all pods of the new version are there", () => {
  const all = { replicas: 2, updatedReplicas: 2, availableReplicas: 2 };
  expect(deployment(all)).toBe("Ready");
  // What is in the status is of the version before.
  expect(deployment(all, { generation: 3 })).toBe("Progressing NotSeenYet");
  expect(deployment({ ...all, replicas: 3 })).toBe("Progressing RollingOut");
  expect(deployment({ ...all, availableReplicas: 1 })).toBe("Progressing RollingOut");
  const late = condition("Progressing", "False", "ProgressDeadlineExceeded");
  expect(deployment({ updatedReplicas: 1, conditions: [late] })).toBe("Failed ProgressDeadlineExceeded");
  // It had been rolled out, and nothing else says that its pods fail now.
  const conditions = [
    condition("Progressing", "True", "NewReplicaSetAvailable"),
    condition("Available", "False", "MinimumReplicasUnavailable"),
  ];
  expect(deployment({ ...all, availableReplicas: 0, conditions })).toBe("Failed MinimumReplicasUnavailable");
});

it("knows a pod that crashes also between two crashes, and one that only begins", () => {
  expect(pod({ state: { waiting: { reason: "ContainerCreating" } } }, "Pending")).toBe("Progressing Because");
  expect(pod({ state: { waiting: { reason: "ImagePullBackOff" } } }, "Pending")).toBe("Failed ImagePullBackOff");
  expect(pod(crashed("2027-01-01T11:58:00Z"))).toBe("Failed Error");
  expect(pod(crashed("2027-01-01T09:00:00Z"))).toBe("Progressing Because");
});

it("goes by the conditions of kinds that it has never heard of", () => {
  expect(custom({})).toBe("Unknown");
  expect(custom({ conditions: [condition("Ready", "True")] })).toBe("Ready");
  expect(custom({ conditions: [condition("Ready", "False", "NoDisk")] })).toBe("Failed NoDisk");
  expect(custom({ conditions: [condition("Ready", "Unknown")] })).toBe("Progressing Because");
  expect(custom({ conditions: [condition("Ready", "False"), condition("Reconciling", "True", "Waits")] })).toBe(
    "Progressing Waits",
  );
  expect(custom({ conditions: [condition("Ready", "False"), condition("Stalled", "True", "BadSpec")] })).toBe(
    "Failed BadSpec",
  );
  const seen = { observedGeneration: 1, conditions: [condition("Ready", "True")] };
  expect(custom(seen, { generation: 2 })).toBe("Progressing NotSeenYet");
});

it("waits until Flux has looked again, as it was asked to", () => {
  expect([release("2", "1"), release("2", "2")]).toEqual(["Progressing NotSeenYet", "Ready"]);
});

it("says that Flux has failed while it tries again and again, also with what it has never fetched", () => {
  const source = (ready: JsonObject, reconciling: string, generation = 1) =>
    said(
      "source.toolkit.fluxcd.io",
      "GitRepository",
      {
        status: {
          observedGeneration: -1,
          conditions: [{ ...condition("Reconciling", "True", reconciling), observedGeneration: 1 }, ready],
        },
      },
      { generation },
    );
  const noBranch = { ...condition("Ready", "False", "GitOperationFailed"), observedGeneration: 1 };
  expect(source(noBranch, "ProgressingWithRetry")).toBe("Failed GitOperationFailed");
  // Somebody has changed it since.
  expect(source(noBranch, "ProgressingWithRetry", 2)).toBe("Progressing NotSeenYet");
  expect(source({ ...condition("Ready", "Unknown"), observedGeneration: 1 }, "Progressing")).toBe(
    "Progressing Progressing",
  );
});
