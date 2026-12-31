import type { Environment } from "@loft/domain/Environment";

/** Whether it is somebody's own computer, or the one that the server runs on: there is far more there than a project. */
export const isWholeComputer = ({ target }: Pick<Environment, "target">): boolean =>
  target._tag === "Local" || target._tag === "Computer";
