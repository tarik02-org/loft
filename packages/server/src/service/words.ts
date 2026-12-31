import type { LocalServerState } from "@loft/domain/LocalServer";

const STATES: Readonly<Record<LocalServerState["state"], string>> = {
  none: "Loft isn't installed on this computer",
  stopped: "Loft is stopped. Start it with: loft service start",
  starting: "Loft is starting",
  running: "Loft is running",
  failing: "Loft doesn't start",
};

/** For a person at a terminal. */
export const wordsOf = ({ state, version, address, log, data, problem }: LocalServerState): string =>
  [
    version === null ? STATES[state] : `${STATES[state]}, version ${version}`,
    ...(address === null ? [] : [`Address  ${address}`]),
    ...(state === "none" ? [] : [`Data     ${data}`, `Log      ${log}`]),
    ...(problem === null ? [] : [problem]),
  ].join("\n");
