import type { EnvironmentId } from "@loft/domain/Environment";
import type { Effort } from "@loft/domain/Model";
import type { Chosen } from "@loft/domain/Profile";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import type { ReactNode } from "react";

import { fromApp } from "../host/appParts.ts";

// What a form asks for that sets up work of an agent.

/** With what an agent works that begins by itself. */
export interface WorkWith {
  readonly model: Chosen;
  /** Of a model; a profile has its own. */
  readonly effort: Effort | null;
}

export interface WorkFieldsProps {
  /** The project that it is in, or inside of; none before there is one. */
  readonly projectId: ProjectId | null;
  /** The zone of a new one that is inside no other. Without it, the one where the app begins new ones. */
  readonly zoneId?: ZoneId;
  /** What the person has chosen, if they have. */
  readonly chosen: WorkWith | undefined;
  /** The `ModelTask` whose model it has, before that of all new threads. */
  readonly option?: string | undefined;
  readonly onChoose: (chosen: WorkWith) => void;
  /** Those that a new project is to begin with. Without it, nobody is asked for any. */
  readonly environments?:
    | {
        readonly ids: ReadonlyArray<EnvironmentId>;
        readonly onChange: (ids: ReadonlyArray<EnvironmentId>) => void;
      }
    | undefined;
  /** Draws the rest of the form, with the fields, and with what it would be now: nothing if there is no model there. */
  readonly children: (known: { readonly fields: ReactNode; readonly work: WorkWith | undefined }) => ReactNode;
}

/** The model and the environments of work that is set up now and begins later. */
export const WorkFields = fromApp("WorkFields");

export interface MessageFieldProps {
  /** In the form, which has what was written as Markdown. */
  readonly name: string;
  readonly initial: string;
  readonly placeholder: string;
  /** The project whose things can be named in it. */
  readonly projectId: ProjectId | null;
}

/** A message to an agent, in a form: with the same signs as any other. */
export const MessageField = fromApp("MessageField");

export interface ProjectFieldProps {
  readonly value: ProjectId | null;
  /** What no project is called here. */
  readonly none: string;
  readonly onChange: (id: ProjectId | null) => void;
}

export const ProjectField = fromApp("ProjectField");
