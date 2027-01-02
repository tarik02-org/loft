import { WaysOut } from "@loft/plugin-aperture/contract/WaysOut";
import { HostClosed } from "@loft/plugin/server/PortConnection";
import type { HostPort } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";

import { HostId, hopsTo } from "../Host.ts";
import { Connections } from "./Connections.ts";
import { Hosts } from "./Hosts.ts";
import { reachFrom } from "./NodeSsh.ts";

/** The hosts, for browsers to go out through. */
export const makeWaysOut = Effect.fn("makeWaysOut")(function* () {
  const hosts = yield* Hosts;
  const connections = yield* Connections;
  return {
    title: "SSH hosts",
    list: Effect.map(hosts.list, (all) =>
      all.map(({ id, name, zones, jumpIds, isTrusted }) => ({
        row: id,
        name,
        zones,
        whyNot:
          isTrusted && hopsTo(all, { jumpIds }).every((hop) => hop.isTrusted) ? null : "Nobody has trusted its key yet",
      })),
    ),
    connect: Effect.fn("WaysOut.connect")(function* (row: string, to: HostPort) {
      const { client } = yield* Effect.catchTag(
        connections.to(HostId.make(row)),
        ["HostProblem", "HostUntrusted"],
        // Whoever tells of it has said the name already.
        ({ message }) => Effect.fail(new HostClosed({ detail: message.replace(/^\S+: /, "it can't be reached: ") })),
      );
      return yield* reachFrom(client, to);
    }),
  };
});

export const waysOut = WaysOut.addMadeWhileThere(makeWaysOut());
