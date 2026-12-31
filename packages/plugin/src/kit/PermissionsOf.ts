import type { Thing } from "@loft/domain/Permission";

import { fromApp } from "../host/appParts.ts";

export interface PermissionsOfProps {
  readonly title: string;
  /** What the policy is called that has these lines, if no other one speaks of the same everywhere. */
  readonly policy: string;
  /** What a person decides about: each may stand for several tools, which get the same word. */
  readonly things: ReadonlyArray<{ readonly label: string; readonly things: ReadonlyArray<Thing> }>;
  readonly onClose: () => void;
}

/** A dialog that says what agents may do with something of the plugin, by lines of policies that hold everywhere. */
export const PermissionsOf = fromApp("PermissionsOf");
