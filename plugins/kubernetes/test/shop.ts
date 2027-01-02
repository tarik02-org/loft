import type { JsonObject } from "../src/server/object.ts";

// A namespace as Flux runs one: a web server of a Helm chart that crashes, and a cache that is well.

export const FLUX = {
  git: "source.toolkit.fluxcd.io/v1",
  kustomize: "kustomize.toolkit.fluxcd.io/v1",
  helm: "helm.toolkit.fluxcd.io/v2",
} as const;

const at = "2026-12-31T10:00:00Z";
const condition = (type: string, status: string, reason: string, message: string) => ({
  type,
  status,
  reason,
  message,
  lastTransitionTime: at,
});

const applied = { "kustomize.toolkit.fluxcd.io/name": "shop", "kustomize.toolkit.fluxcd.io/namespace": "flux-system" };
const released = { "helm.toolkit.fluxcd.io/name": "web", "helm.toolkit.fluxcd.io/namespace": "shop" };

const container = (name: string) => ({ name, image: `registry.example/${name}:1` });
const podSpec = (name: string) => ({ containers: [container(name)] });

export const named = (
  apiVersion: string,
  kind: string,
  name: string,
  more: JsonObject = {},
  { namespace = "shop", ...metadata }: JsonObject = {},
): JsonObject => ({
  apiVersion,
  kind,
  metadata: { name, ...(namespace === null ? {} : { namespace }), ...metadata },
  ...more,
});

export const deployment = (name: string, labels: JsonObject = {}, replicas = 2): JsonObject =>
  named(
    "apps/v1",
    "Deployment",
    name,
    {
      spec: {
        replicas,
        selector: { matchLabels: { app: name } },
        template: { metadata: { labels: { app: name } }, spec: podSpec(name) },
      },
    },
    { labels },
  );

const git = named(
  FLUX.git,
  "GitRepository",
  "infra",
  {
    spec: { interval: "1m", url: "ssh://git@git.example/harbour/infra", ref: { branch: "main" } },
    status: {
      observedGeneration: 1,
      conditions: [condition("Ready", "True", "Succeeded", "stored artifact")],
      artifact: {
        digest: "sha256:0000000000000000000000000000000000000000000000000000000000000000",
        lastUpdateTime: at,
        path: "x",
        revision: "main@sha1:4f6c1d2",
        url: "http://source/x",
      },
    },
  },
  { namespace: "flux-system" },
);
const kustomization = named(
  FLUX.kustomize,
  "Kustomization",
  "shop",
  {
    spec: { interval: "10m", path: "./apps/shop", prune: true, sourceRef: { kind: "GitRepository", name: "infra" } },
    status: {
      observedGeneration: 1,
      conditions: [condition("Ready", "True", "ReconciliationSucceeded", "Applied revision")],
    },
  },
  { namespace: "flux-system" },
);
const helmRepository = named(FLUX.git, "HelmRepository", "charts", {
  spec: { interval: "1h", url: "https://reader:hunter2@charts.example" },
  status: { observedGeneration: 1, conditions: [condition("Ready", "True", "Succeeded", "stored artifact")] },
});
const helmRelease = named(
  FLUX.helm,
  "HelmRelease",
  "web",
  {
    spec: {
      interval: "10m",
      chart: { spec: { chart: "web", version: "1.2.3", sourceRef: { kind: "HelmRepository", name: "charts" } } },
    },
    status: {
      observedGeneration: 1,
      conditions: [condition("Ready", "False", "UpgradeFailed", "Helm upgrade failed: timed out")],
    },
  },
  { labels: applied },
);

/** In the order in which one needs the other. Each owner has to be there first, to know its `uid`. */
export const SHOP: ReadonlyArray<JsonObject> = [
  named("v1", "Namespace", "flux-system", {}, { namespace: null }),
  named("v1", "Namespace", "shop", {}, { namespace: null }),
  git,
  kustomization,
  helmRepository,
  helmRelease,
  {
    ...deployment("web", released),
    status: {
      observedGeneration: 1,
      replicas: 2,
      updatedReplicas: 2,
      conditions: [
        condition(
          "Progressing",
          "False",
          "ProgressDeadlineExceeded",
          'ReplicaSet "web-5d4" has timed out progressing.',
        ),
      ],
    },
  },
  {
    ...deployment("cache", applied, 1),
    status: { observedGeneration: 1, replicas: 1, updatedReplicas: 1, readyReplicas: 1, availableReplicas: 1 },
  },
];

const ownedBy = (apiVersion: string, kind: string, name: string, uid: string) => ({
  ownerReferences: [{ apiVersion, kind, name, uid, controller: true }],
});

export const replicaSet = (uid: string): JsonObject => {
  const { spec } = deployment("web");
  return named("apps/v1", "ReplicaSet", "web-5d4", { spec: spec ?? {} }, ownedBy("apps/v1", "Deployment", "web", uid));
};
export const crashing = (name: string, uid: string): JsonObject =>
  named(
    "v1",
    "Pod",
    name,
    {
      spec: podSpec("web"),
      status: {
        phase: "Running",
        conditions: [condition("PodScheduled", "True", "", ""), condition("Ready", "False", "ContainersNotReady", "")],
        containerStatuses: [
          {
            name: "web",
            image: "registry.example/web:1",
            imageID: "",
            ready: false,
            restartCount: 12,
            state: { waiting: { reason: "CrashLoopBackOff", message: "back-off 5m0s restarting failed container" } },
            lastState: { terminated: { exitCode: 137, reason: "OOMKilled", startedAt: at, finishedAt: at } },
          },
        ],
      },
    },
    { labels: { app: "web" }, ...ownedBy("apps/v1", "ReplicaSet", "web-5d4", uid) },
  );
export const unscheduled = (name: string): JsonObject =>
  named("v1", "Pod", name, {
    spec: podSpec("report"),
    status: {
      phase: "Pending",
      conditions: [
        condition("PodScheduled", "False", "Unschedulable", "0/3 nodes are available: 3 Insufficient memory."),
      ],
    },
  });
