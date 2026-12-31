import type { TroubleKind } from "@loft/ui/Trouble";

import type { Problem } from "../src/ServerProblem.ts";

/** A server as a person knows it. The scheme is said where it is not the one to expect. */
export const nameOf = (server: string): string => server.replace(/^https:\/\//, "");

interface Told {
  readonly kind: TroubleKind;
  readonly says: string;
  /** Whether it may be over without anybody doing something here. */
  readonly passes: boolean;
}

export function tell({ reason, detail }: Problem, server: string): Told {
  const name = nameOf(server);
  switch (reason) {
    case "unreachable":
      return { kind: "unreachable", says: `Can't reach ${name}`, passes: true };
    case "notReady":
      return { kind: "unreachable", says: `The database of ${name} isn't responding`, passes: true };
    case "certificate":
      return { kind: "broken", says: `${name} wasn't opened, because its certificate isn't valid`, passes: false };
    case "anotherKey":
      return {
        kind: "broken",
        says: `${name} has a different key than before. If you set up Loft again, remove the server and connect again. Otherwise someone may be intercepting the connection`,
        passes: false,
      };
    case "open":
      return {
        kind: "broken",
        says: "This connection isn't encrypted, so others on the same network can read everything",
        passes: false,
      };
    case "local":
      return { kind: "broken", says: detail.split("\n")[0] ?? "", passes: false };
    case "notLoft":
      return { kind: "missing", says: `There's no Loft at ${name}, or its version is too old`, passes: false };
  }
}
