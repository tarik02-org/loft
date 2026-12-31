import type { Environment } from "@loft/domain/Environment";
import { ENV, refOf } from "@loft/domain/Equipment";

import type { Equipped } from "./Projects.ts";

/** The environment that a call means: the one that it names, or else the only one, or else the main one. */
export const environmentMeant = (
  { environments, settings }: Pick<Equipped, "environments" | "settings">,
  at: string | undefined,
): Environment | undefined => {
  if (at !== undefined) {
    return environments.find(({ name }) => name === at);
  }
  const main = settings.mains.get(ENV)?.value;
  return environments.length === 1 ? environments[0] : environments.find(({ name }) => refOf(ENV, name) === main);
};
