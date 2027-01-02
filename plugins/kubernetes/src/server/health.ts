import * as Plural from "@loft/utils/Plural";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isBuiltIn } from "./api/discovery.ts";
import type { KindOf } from "./api/discovery.ts";
import { maybe } from "./api/maybe.ts";
import { isFlux, REQUESTED } from "./flux.ts";
import { isPod } from "./object.ts";
import type { KubeObject } from "./object.ts";

/** How something does, by what its cluster says of it. */
export type Health =
  | { readonly _tag: "Ready" }
  | ({ readonly _tag: "Progressing" } & Why)
  | ({ readonly _tag: "Failed" } & Why)
  /** It does not say, as most that only hold settings. */
  | { readonly _tag: "Unknown" };
export interface Why {
  readonly reason: string;
  readonly message: string;
  /** Since when, in milliseconds since the epoch, as far as that is known. */
  readonly since: number | undefined;
}

const READY: Health = { _tag: "Ready" };
const UNKNOWN: Health = { _tag: "Unknown" };
const since = (time: string | undefined): number | undefined => {
  const at = time === undefined ? Number.NaN : Date.parse(time);
  return Number.isNaN(at) ? undefined : at;
};
const progressing = (reason: string, message: string, at?: number): Health => ({
  _tag: "Progressing",
  reason,
  message,
  since: at,
});
const failed = (reason: string, message: string, at?: number): Health => ({
  _tag: "Failed",
  reason,
  message,
  since: at,
});

const Text = maybe(Schema.String);
const Count = maybe(Schema.Finite);

const Condition = Schema.Struct({
  type: Schema.String,
  status: Schema.String,
  reason: Text,
  message: Text,
  lastTransitionTime: Text,
  observedGeneration: Count,
});
type Condition = typeof Condition.Type;
const Conditions = maybe(Schema.Array(Condition));

const General = Schema.Struct({
  spec: maybe(Schema.Struct({ suspend: maybe(Schema.Boolean) })),
  status: maybe(Schema.Struct({ conditions: Conditions, observedGeneration: Count, lastHandledReconcileAt: Text })),
});

const State = maybe(
  Schema.Struct({
    waiting: maybe(Schema.Struct({ reason: Text, message: Text })),
    terminated: maybe(Schema.Struct({ reason: Text, exitCode: Count, finishedAt: Text })),
  }),
);
const Containers = maybe(
  Schema.Array(
    Schema.Struct({
      name: Schema.String,
      ready: maybe(Schema.Boolean),
      restartCount: Count,
      state: State,
      lastState: State,
    }),
  ),
);
const PodStatus = Schema.Struct({
  status: maybe(
    Schema.Struct({
      phase: Text,
      reason: Text,
      message: Text,
      conditions: Conditions,
      containerStatuses: Containers,
      initContainerStatuses: Containers,
    }),
  ),
});

const Workload = Schema.Struct({
  spec: maybe(Schema.Struct({ replicas: Count })),
  status: maybe(
    Schema.Struct({
      conditions: Conditions,
      replicas: Count,
      updatedReplicas: Count,
      readyReplicas: Count,
      availableReplicas: Count,
      desiredNumberScheduled: Count,
      updatedNumberScheduled: Count,
      numberAvailable: Count,
      phase: Text,
    }),
  ),
});

/** What one says of itself in this form; empty where it says it in another one. */
const reading = <A extends { readonly spec?: unknown; readonly status?: unknown }, I>(
  form: Schema.Codec<A, I>,
): ((object: KubeObject) => Partial<A>) => {
  const decode = Schema.decodeUnknownOption(form);
  return ({ raw }) => Option.getOrElse(decode(raw), (): Partial<A> => ({}));
};
const generalIn = reading(General);
const podIn = reading(PodStatus);
const workloadIn = reading(Workload);

/** What a container waits for that comes by itself. All else that one waits for is trouble. */
const COMING: ReadonlySet<string> = new Set(["ContainerCreating", "PodInitializing"]);
/** One that restarted so often, and so lately, will again: between two crashes it seems to run. */
const RESTARTS = 3;
const LATELY = 15 * 60_000;

export interface ContainerTrouble extends Why {
  readonly container: string;
  readonly restarts: number;
}

/** What is wrong with the containers of a pod. */
export function troublesIn(object: KubeObject, now: number): ReadonlyArray<ContainerTrouble> {
  const { status } = podIn(object);
  return [...(status?.initContainerStatuses ?? []), ...(status?.containerStatuses ?? [])].flatMap(
    ({ name, ready, restartCount: restarts = 0, state, lastState }) => {
      const last = lastState?.terminated;
      const ended =
        last === undefined
          ? ""
          : `${Plural.count(restarts, "restart")}, after exit code ${last.exitCode ?? "?"} (${last.reason ?? "no reason"}).`;
      const at = since(last?.finishedAt);
      const trouble = (reason: string, message: string): ContainerTrouble => ({
        container: name,
        restarts,
        reason,
        message: [message.replace(/([^.])$/, "$1."), ended].filter((part) => part !== "").join(" "),
        since: at,
      });
      const waiting = state?.waiting?.reason;
      if (waiting !== undefined && !COMING.has(waiting)) {
        return [trouble(waiting, state?.waiting?.message ?? "")];
      }
      const isCrashing = restarts >= RESTARTS && at !== undefined && now - at < LATELY && last?.exitCode !== 0;
      return isCrashing && ready !== true
        ? [trouble(last?.reason ?? "Restarting", "It restarts again and again.")]
        : [];
    },
  );
}

const conditionIn = (all: ReadonlyArray<Condition> | undefined, type: string): Condition | undefined =>
  all?.find((one) => one.type === type);
const byCondition = (made: typeof failed, { type, reason, message, lastTransitionTime }: Condition): Health =>
  made(reason ?? `Not${type}`, message ?? "", since(lastTransitionTime));

function podHealth(object: KubeObject, now: number): Health {
  const { status } = podIn(object);
  if (status?.phase === "Succeeded") {
    return READY;
  }
  if (status?.phase === "Failed") {
    return failed(status.reason ?? "Failed", status.message ?? "", since(object.head.creationTimestamp));
  }
  const [trouble] = troublesIn(object, now);
  if (trouble !== undefined) {
    return failed(trouble.reason, `${trouble.container}: ${trouble.message}`, trouble.since);
  }
  const scheduled = conditionIn(status?.conditions, "PodScheduled");
  if (scheduled?.status === "False") {
    return byCondition(failed, scheduled);
  }
  const ready = conditionIn(status?.conditions, "Ready");
  return ready?.status === "True"
    ? READY
    : progressing(
        ready?.reason ?? "Pending",
        ready?.message ?? "",
        since(ready?.lastTransitionTime) ?? since(object.head.creationTimestamp),
      );
}

const rolling = (done: number, wanted: number, what: string): Health =>
  progressing("RollingOut", `${done} of ${wanted} ${what}`);

function deploymentHealth(object: KubeObject): Health {
  const { spec, status } = workloadIn(object);
  const wanted = spec?.replicas ?? 1;
  const updated = status?.updatedReplicas ?? 0;
  const available = status?.availableReplicas ?? 0;
  const progress = conditionIn(status?.conditions, "Progressing");
  const noReplicas = conditionIn(status?.conditions, "ReplicaFailure");
  if (progress?.status === "False") {
    return byCondition(failed, progress);
  }
  if (noReplicas?.status === "True") {
    return byCondition(failed, noReplicas);
  }
  if (updated < wanted) {
    return rolling(updated, wanted, "pods are of the new version");
  }
  if ((status?.replicas ?? 0) > updated) {
    return progressing("RollingOut", `${(status?.replicas ?? 0) - updated} pods of the old version are left`);
  }
  if (available < wanted) {
    const isAvailable = conditionIn(status?.conditions, "Available");
    // The rollout was over by then: nothing else says that it does not come back.
    return progress?.reason === "NewReplicaSetAvailable" && isAvailable?.status === "False"
      ? byCondition(failed, isAvailable)
      : rolling(available, wanted, "pods are available");
  }
  return READY;
}

/** Of those that say no more than how far they are. */
const rolledOut = (wanted: number, updated: number, there: number, what: string): Health =>
  updated < wanted
    ? rolling(updated, wanted, "pods are of the new version")
    : there < wanted
      ? rolling(there, wanted, what)
      : READY;

function statefulHealth(object: KubeObject): Health {
  const { spec, status: { replicas = 0, updatedReplicas = replicas, readyReplicas = 0 } = {} } = workloadIn(object);
  return rolledOut(spec?.replicas ?? 1, updatedReplicas, readyReplicas, "pods are ready");
}

function daemonHealth(object: KubeObject): Health {
  const { status = {} } = workloadIn(object);
  const { desiredNumberScheduled = 0, updatedNumberScheduled = 0, numberAvailable = 0 } = status;
  return rolledOut(desiredNumberScheduled, updatedNumberScheduled, numberAvailable, "pods are available");
}

/** Those that say whether all is well, the first one that there is. */
const MAIN = ["Ready", "Available", "Healthy", "Established", "Programmed", "Accepted", "Synced"];
/** Of all kinds that say it at all: true where something is wrong. */
const BAD = new Set(["Stalled", "Failed", "DiskPressure", "MemoryPressure", "PIDPressure", "NetworkUnavailable"]);
/** Flux goes on with what has failed, so it is reconciling all the time. */
const RETRYING = "ProgressingWithRetry";
/** Of an autoscaler, false where something is wrong. */
const ABLE = new Set(["AbleToScale", "ScalingActive"]);

/** By the conditions that most kinds have, built in or not. */
function generalHealth(object: KubeObject): Health {
  const { spec, status } = generalIn(object);
  const all = status?.conditions;
  const requested = object.head.annotations?.[REQUESTED];
  const isAsked =
    isFlux(object.kind) &&
    spec?.suspend !== true &&
    requested !== undefined &&
    status?.lastHandledReconcileAt !== requested;
  const main = MAIN.flatMap((type) => conditionIn(all, type) ?? [])[0];
  // Flux counts only what went well there, so one that never did stays at -1.
  const counted = status?.observedGeneration;
  const isUnseen =
    counted !== undefined && Math.max(counted, main?.observedGeneration ?? counted) < (object.head.generation ?? 0);
  if (isAsked || isUnseen) {
    return progressing("NotSeenYet", "Its controller hasn't looked at the last change yet");
  }
  const bad = all?.find(({ type, status: is }) => BAD.has(type) && is === "True");
  if (bad !== undefined) {
    return byCondition(failed, bad);
  }
  const unable = all?.find(
    ({ type, status: is, reason }) => ABLE.has(type) && is === "False" && reason !== "ScalingDisabled",
  );
  if (unable !== undefined) {
    return byCondition(failed, unable);
  }
  const complete = conditionIn(all, "Complete");
  if (complete?.status === "True") {
    return READY;
  }
  const reconciling = conditionIn(all, "Reconciling");
  if (main?.status === "True") {
    return READY;
  }
  if (reconciling?.status === "True" && !(reconciling.reason === RETRYING && main?.status === "False")) {
    return byCondition(progressing, reconciling);
  }
  return main === undefined ? UNKNOWN : byCondition(main.status === "False" ? failed : progressing, main);
}

const phaseIn = (object: KubeObject): string | undefined => workloadIn(object).status?.phase;

/** Those whose conditions say too little. */
const OWN: Readonly<Record<string, (object: KubeObject, now: number) => Health>> = {
  Pod: podHealth,
  Deployment: deploymentHealth,
  StatefulSet: statefulHealth,
  DaemonSet: daemonHealth,
  Job: (object) => {
    const health = generalHealth(object);
    return health._tag === "Unknown" ? progressing("Running", "The job hasn't ended") : health;
  },
  PersistentVolumeClaim: (object) => {
    const phase = phaseIn(object);
    return phase === "Bound"
      ? READY
      : phase === "Lost"
        ? failed("Lost", "Its volume is gone")
        : progressing(phase ?? "Pending", "It has no volume yet", since(object.head.creationTimestamp));
  },
  PersistentVolume: (object) => (phaseIn(object) === "Failed" ? failed("Failed", "It couldn't be reclaimed") : READY),
};

const isOwn = (kind: KindOf) => isBuiltIn(kind) && Object.hasOwn(OWN, kind.kind);

/** How one does. `now` is in milliseconds since the epoch. */
export function healthOf(object: KubeObject, now: number): Health {
  const { deletionTimestamp, generation } = object.head;
  if (deletionTimestamp !== undefined) {
    return progressing("Terminating", "It is being deleted", since(deletionTimestamp));
  }
  const own = isOwn(object.kind) ? OWN[object.kind.kind] : undefined;
  if (own === undefined) {
    return generalHealth(object);
  }
  const observed = generalIn(object).status?.observedGeneration;
  return observed !== undefined && observed < (generation ?? 0)
    ? progressing("NotSeenYet", "Its controller hasn't looked at the last change yet")
    : own(object, now);
}

/** Whether it is a pod that failed and is left for people to look at: nothing starts it again. */
export const isLeftover = (object: KubeObject): boolean => isPod(object.kind) && phaseIn(object) === "Failed";

/** Whether somebody has told its controller to leave it alone. */
export const isSuspended = (object: KubeObject): boolean => generalIn(object).spec?.suspend === true;
