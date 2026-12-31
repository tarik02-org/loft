import type { EnvironmentId } from "@loft/domain/Environment";
import type { Ref } from "react";

import { fromApp } from "../host/appParts.ts";

export interface PathFieldProps {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  /** The folder that a path is from which does not say it, and the home folder there, by their full paths. */
  readonly folder: string;
  readonly home: string;
  /** As people write it: `~/work/tides`. */
  readonly value: string;
  /** Its last part where nobody writes another one. It is marked as somebody comes, and typing replaces it. */
  readonly name: string;
  readonly disabled?: boolean;
  readonly onChange: (value: string) => void;
  readonly ref?: Ref<HTMLInputElement>;
}

/** The path of something new in an environment, which offers the folders there. Enter sends the form around it. */
export const PathField = fromApp("PathField");
