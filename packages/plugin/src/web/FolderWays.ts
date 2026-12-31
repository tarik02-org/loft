import type { EnvironmentId } from "@loft/domain/Environment";
import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import type { ComponentType } from "react";

import { Opening } from "../Opening.ts";
import type { Icon } from "./Tab.tsx";

export interface FolderWayProps {
  readonly environmentId: EnvironmentId;
  /** The folder in which the person is, by its full path: the new one goes in there. */
  readonly folder: string;
  /** That of the environment's user. */
  readonly home: string;
  /** Has the new one chosen, by its full path. It is there already, and this fails if it could not be chosen. */
  readonly onChoose: (path: string) => Effect.Effect<unknown, Reason>;
  /** To the folders again. */
  readonly onBack: () => void;
}

/** One more way to get a folder in an environment, where a person chooses one: beside making an empty one. */
export interface FolderWay {
  /** On its button: `Clone…`. */
  readonly label: string;
  readonly icon: Icon;
  /** Is shown in place of the folders, in the same box, with a way back. */
  readonly body: ComponentType<FolderWayProps>;
}

export class FolderWays extends Opening<FolderWays, FolderWay>()("@loft/plugin/web/FolderWays") {}
