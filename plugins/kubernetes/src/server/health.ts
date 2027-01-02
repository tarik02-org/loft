import * as Plural from "@loft/utils/Plural";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isBuiltIn } from "./api/discovery.ts";
import type { KindOf } from "./api/discovery.ts";
import { isFlux } from "./flux.ts";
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
const since = (time: string | null | undefined): number | undefined => {
  const at = time === null || time === undefined ? Number.NaN : Date.parse(time);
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

const Text = Schema.optionalKey(Schema.NullOr(Schema.String));
const Count = Schema.optionalKey(Schema.NullOr(Schema.Finite));
const ConditionShape = Schema.Struct({
  type: Schema.String,
  status: Schema.String,
  reason: Text,
  message: Text,
  lastTransitionTime: Text,
  observedGeneration: Count,
});
export type Condition = typeof ConditionShape.Type;
const Conditions = Schema.optionalKey(Schema.NullOr(Schema.Array(ConditionShape)));
const some = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.optionalKey(Schema.NullOr(Schema.Struct(fields)));

const General = Schema.Struct({
  spec: some({ suspend: Schema.optionalKey(Schema.NullOr(Schema.Boolean)) }),
  status: some({ conditions: Conditions, observedGeneration: Count, lastHandledReconcileAt: Text }),
});
const generalOf = Schema.decodeUnknownOption(General);

const State = Schema.optionalKey(
  Schema.NullOr(
    Schema.Struct({
      waiting: some({ reason: Text, message: Text }),
      terminated: some({ reason: Text, message: Text, exitCode: Count, finishedAt: Text }),
    }),
  ),
);
const ContainerStatus = Schema.Struct({
  name: Schema.String,
  ready: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  restartCount: Count,
  state: State,
  lastState: State,
});
const Containers = Schema.optionalKey(Schema.NullOr(Schema.Array(ContainerStatus)));
const PodStatus = Schema.Struct({
  status: some({
    phase: Text,
    reason: Text,
    message: Text,
    conditions: Conditions,
    containerStatuses: Containers,
    initContainerStatuses: Containers,
  }),
});
const podOf = Schema.decodeUnknownOption(PodStatus);

const Workload = Schema.Struct({
  spec: some({ replicas: Count }),
  status: some({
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
});
const workloadOf = Schema.decodeUnknownOption(Workload);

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
  const status = Option.getOrUndefined(podOf(object.raw))?.status;
  return [...(status?.initContainerStatuses ?? []), ...(status?.containerStatuses ?? [])].flatMap(
    ({ name, ready, restartCount, state, lastState }) => {
      const restarts = restartCount ?? 0;
      const last = lastState?.terminated ?? undefined;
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
      const waiting = state?.waiting?.reason ?? undefined;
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

const conditionIn = (all: ReadonlyArray<Condition> | null | undefined, type: string): Condition | undefined =>
  all?.find((one) => one.type === type);
const byCondition = (made: typeof failed, { type, reason, message, lastTransitionTime }: Condition): Health =>
  made(reason ?? `Not${type}`, message ?? "", since(lastTransitionTime));

function podHealth(object: KubeObject, now: number): Health {
  const status = Option.getOrUndefined(podOf(object.raw))?.status;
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
  const { spec, status } = Option.getOrElse(workloadOf(object.raw), (): typeof Workload.Type => ({}));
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

function statefulHealth(object: KubeObject): Health {
  const { spec, status } = Option.getOrElse(workloadOf(object.raw), (): typeof Workload.Type => ({}));
  const wanted = spec?.replicas ?? 1;
  const [updated, ready] = [status?.updatedReplicas ?? status?.replicas ?? 0, status?.readyReplicas ?? 0];
  return updated < wanted
    ? rolling(updated, wanted, "pods are of the new version")
    : ready < wanted
      ? rolling(ready, wanted, "pods are ready")
      : READY;
}

function daemonHealth(object: KubeObject): Health {
  const status = Option.getOrUndefined(workloadOf(object.raw))?.status;
  const wanted = status?.desiredNumberScheduled ?? 0;
  const [updated, available] = [status?.updatedNumberScheduled ?? 0, status?.numberAvailable ?? 0];
  return updated < wanted
    ? rolling(updated, wanted, "pods are of the new version")
    : available < wanted
      ? rolling(available, wanted, "pods are available")
      : READY;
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
  const { spec, status } = Option.getOrElse(generalOf(object.raw), (): typeof General.Type => ({}));
  const all = status?.conditions;
  const requested = object.head.annotations?.["reconcile.fluxcd.io/requestedAt"];
  const isAsked =
    isFlux(object.kind) &&
    spec?.suspend !== true &&
    requested !== undefined &&
    status?.lastHandledReconcileAt !== requested;
  const main = MAIN.flatMap((type) => conditionIn(all, type) ?? [])[0];
  // Flux counts only what went well there, so one that never did stays at -1.
  const counted = status?.observedGeneration ?? undefined;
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

const phaseIn = (object: KubeObject): string | undefined =>
  Option.getOrUndefined(workloadOf(object.raw))?.status?.phase ?? undefined;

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
  if (deletionTimestamp !== undefined && deletionTimestamp !== null) {
    return progressing("Terminating", "It is being deleted", since(deletionTimestamp));
  }
  const observed = Option.getOrUndefined(generalOf(object.raw))?.status?.observedGeneration;
  const own = isOwn(object.kind) ? OWN[object.kind.kind] : undefined;
  if (own === undefined) {
    return generalHealth(object);
  }
  return typeof observed === "number" && observed < (generation ?? 0)
    ? progressing("NotSeenYet", "Its controller hasn't looked at the last change yet")
    : own(object, now);
}

/** Whether it is a pod that failed and is left for people to look at: nothing starts it again. */
export const isLeftover = (object: KubeObject): boolean =>
  object.kind.kind === "Pod" && isBuiltIn(object.kind) && phaseIn(object) === "Failed";

/** Whether somebody has told its controller to leave it alone. */
export const isSuspended = (object: KubeObject): boolean =>
  Option.getOrUndefined(generalOf(object.raw))?.spec?.suspend === true;
