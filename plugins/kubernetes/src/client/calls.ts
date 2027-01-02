import { callLabel, callVerbs, textIn } from "@loft/plugin/client/Calls";
import type { CallLabel, CallLooks, CallVerbs, ShownCall } from "@loft/plugin/client/Calls";

/** `Deployment web in home`, or what of it there is. */
const resourceIn = (call: ShownCall["call"]): string | undefined => {
  const [kind, name, cluster] = ["kind", "name", "cluster"].map((key) => textIn(call, key));
  return cluster === undefined
    ? undefined
    : [kind, name, ...(kind === undefined ? [cluster] : ["in", cluster])].filter(Boolean).join(" ");
};
const on = (verbs: CallVerbs): CallLabel => callLabel(verbs, resourceIn);

const commandIn = ({ arguments: given }: ShownCall["call"]): string | undefined => {
  const { command } = given;
  return Array.isArray(command) ? command.join(" ") : undefined;
};

/** What an agent did in clusters, in words. */
export const CALLS: CallLooks = {
  icon: "globe",
  kind: "online",
  kinds: {
    kubernetes__apply: "service",
    kubernetes__restart: "service",
    kubernetes__scale: "service",
    kubernetes__reconcile: "service",
    kubernetes__suspend: "service",
    kubernetes__resume: "service",
    kubernetes__delete: "service",
    kubernetes__exec: "host",
    kubernetes__watch: "wait",
    kubernetes__stop_watching: "wait",
  },
  together: (count) => (count === 1 ? "Worked on a cluster" : `Worked on clusters ${count} times`),
  labels: {
    kubernetes__clusters: () => "Looked at its clusters",
    kubernetes__diagnose: on(
      callVerbs("Looking for problems in", "Looked for problems in", "Didn't look for problems in", "looking into"),
    ),
    kubernetes__list: on(callVerbs("Listing", "Listed", "Didn't list", "listing")),
    kubernetes__get: on(callVerbs("Reading", "Read", "Didn't read", "reading")),
    kubernetes__logs: on(callVerbs("Reading logs of", "Read logs of", "Didn't read logs of", "reading logs of")),
    kubernetes__events: on(
      callVerbs("Reading events of", "Read events of", "Didn't read events of", "reading events of"),
    ),
    kubernetes__watch: on(callVerbs("Watching", "Watches", "Didn't watch", "watching")),
    kubernetes__stop_watching: on(callVerbs("Ending the watch on", "No longer watches", "Still watches", "watching")),
    kubernetes__apply: callLabel(
      callVerbs("Applying manifests to", "Applied manifests to", "Didn't apply manifests to", "applying manifests to"),
      (call) => textIn(call, "cluster"),
    ),
    kubernetes__restart: on(callVerbs("Restarting", "Restarted", "Didn't restart", "restarting")),
    kubernetes__scale: on(callVerbs("Scaling", "Scaled", "Didn't scale", "scaling")),
    kubernetes__reconcile: on(callVerbs("Reconciling", "Reconciled", "Didn't reconcile", "reconciling")),
    kubernetes__suspend: on(callVerbs("Suspending", "Suspended", "Didn't suspend", "suspending")),
    kubernetes__resume: on(callVerbs("Resuming", "Resumed", "Didn't resume", "resuming")),
    kubernetes__delete: on(callVerbs("Deleting", "Deleted", "Didn't delete", "deleting")),
    kubernetes__exec: callLabel(callVerbs("Running", "Ran", "Didn't run", "running"), (call) => {
      const [command, resource] = [commandIn(call), resourceIn(call)];
      return command === undefined || resource === undefined ? undefined : `${command} in ${resource}`;
    }),
  },
};
