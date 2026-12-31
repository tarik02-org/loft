import { EnvironmentId } from "@loft/domain/Environment";
import type { Machine } from "@loft/domain/Machine";
import { ProviderId } from "@loft/domain/Template";

const SPEC: Machine["spec"] = {
  provider: ProviderId.make("p"),
  image: "debian",
  cpus: 1,
  memoryMb: 512,
  setup: "",
  folders: ["~/work", "/srv"],
  retention: {},
};

/** An environment that Loft made, and that is awake. */
export const box = (change: Partial<Machine> = {}): Machine => {
  const spec = change.spec ?? SPEC;
  return {
    environmentId: EnvironmentId.make("e"),
    spec,
    fromTemplate: change.fromTemplate ?? spec,
    projectId: null,
    kept: false,
    state: "hot",
    wanted: "hot",
    keepsPrograms: true,
    isAway: false,
    problem: null,
    heldUntil: null,
    archive: null,
    next: null,
    ...change,
  };
};
