import type { Session } from "@aperture-browser/control-api";

import type { ApertureProblem, BrowserState } from "../Browser.ts";

/** What a session is for a person, by what Aperture says of it. */
export const stateOf = ({
  observedState,
  desiredState,
}: Pick<typeof Session.Type, "observedState" | "desiredState">): BrowserState => {
  switch (observedState) {
    case "running":
    case "failed":
    case "gone":
    case "starting":
      return observedState;
    case "restoring":
      return "starting";
    case "suspended":
    case "suspending":
      return desiredState === "suspended" ? "suspended" : "asleep";
  }
};

export const isMissing = ({ reason }: ApertureProblem) => reason === "Missing";
