import type { EnvironmentId } from "@loft/domain/Environment";

import { fromApp } from "../host/appParts.ts";

export interface EnvironmentNoticeProps {
  readonly environmentId: EnvironmentId;
  readonly error: Error;
}

/** Why an environment did not answer: that it sleeps, with what wakes it, or `error`, with what trusts a host that nobody has trusted. */
export const EnvironmentNotice = fromApp("EnvironmentNotice");
