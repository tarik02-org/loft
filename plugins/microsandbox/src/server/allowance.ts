import type { AwakeLimits } from "@loft/plugin/server/EnvironmentProvider";

import type { Server, Together } from "../Server.ts";
import type { Most } from "./ProgramStore.ts";

/** For Loft, its database and whatever else runs on a server. */
const LEAST_FREE_MB = 2048;
const STEP_MB = 256;

/** How much memory sandboxes may have of a server where nobody has said it: three quarters, as a guest grows to what it was given. */
export const usualMemoryMb = (memoryMb: number): number =>
  Math.max(0, Math.floor(Math.min((memoryMb * 3) / 4, memoryMb - LEAST_FREE_MB) / STEP_MB) * STEP_MB);

/** What holds for all sandboxes of a server whose program is there. `usual` is what that goes by itself, if it does. */
export const allowanceOf = (
  {
    togetherAwake,
    togetherCpus,
    togetherMemoryMb,
    togetherDiskGb,
    memoryMb,
  }: Most & { readonly memoryMb: number | null },
  usual: Together | null,
): NonNullable<Server["together"]> => ({
  said: { awake: togetherAwake, cpus: togetherCpus, memoryMb: togetherMemoryMb, diskGb: togetherDiskGb },
  usual: usual ?? { cpus: null, memoryMb: memoryMb === null ? null : usualMemoryMb(memoryMb), diskGb: null },
  isComputer: usual !== null,
});

/** The same as Loft counts by it. Past what is only usual for a server, a person may go. */
export const limitsIn = ({ said, usual, isComputer }: NonNullable<Server["together"]>): AwakeLimits => {
  const cpus = said.cpus ?? usual.cpus;
  const memoryMb = said.memoryMb ?? (isComputer ? usual.memoryMb : null);
  return {
    ...(said.awake === null ? {} : { sandboxes: said.awake }),
    ...(cpus === null ? {} : { cpus }),
    ...(memoryMb === null ? (usual.memoryMb === null ? {} : { usualMemoryMb: usual.memoryMb }) : { memoryMb }),
  };
};
