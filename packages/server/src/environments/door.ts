import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";

import { unavailable } from "./failures.ts";
import { isAwake } from "./MachineRecords.ts";
import type { MachineRecord } from "./MachineStore.ts";

export const deleted = (environment: Pick<Environment, "name">) => unavailable(environment, "Gone", "it was deleted");

/** Why an environment that Loft made cannot be worked with now, if it cannot. */
export const closedBecause = (
  environment: Pick<Environment, "name">,
  record: MachineRecord | undefined,
): EnvironmentUnavailable | undefined => {
  if (record === undefined || record.state === "deleted" || record.wanted === "deleted") {
    return deleted(environment);
  }
  if (isAwake(record)) {
    return undefined;
  }
  if (record.state === "lost") {
    return unavailable(environment, "Gone", record.problem ?? "it was lost");
  }
  if (record.problem !== null) {
    return unavailable(environment, "Unreachable", record.problem);
  }
  return record.wanted === "hot"
    ? unavailable(environment, "Waking", record.state === "requested" ? "it is being made" : "it is waking up")
    : unavailable(environment, "Asleep", record.state === "archived" ? "it is archived" : "it is asleep");
};
