import { isAddress, isPublicAddress } from "@loft/domain/networks";
import * as Effect from "effect/Effect";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";

import { McpUnreachable } from "./McpError.ts";

/**
 * Names or addresses of hosts that may be in a private network, or speak without TLS; all others must be public. `all`
 * is for a server the person trusts to know their network, such as one at home that signs in at another machine there.
 */
export type PrivateHosts = ReadonlyArray<string> | "all";

export const blocked = (host: string) =>
  new McpUnreachable({ reason: { _tag: "Blocked" }, detail: `${host} is not a public address` });

export const bare = (host: string): string => host.replace(/^\[|\]$/g, "").toLowerCase();

export const checkHosts = (privateHosts: PrivateHosts) => {
  const known = new Set(privateHosts === "all" ? [] : privateHosts.map(bare));
  return (host: string, protocol: string): "Direct" | "Resolve" | McpUnreachable => {
    if (privateHosts === "all" || known.has(host)) {
      return "Direct";
    }
    if (protocol !== "https:") {
      return new McpUnreachable({ reason: { _tag: "Blocked" }, detail: `${host} is not reached with https` });
    }
    if (!isAddress(host)) {
      return "Resolve";
    }
    return isPublicAddress(host) ? "Direct" : blocked(host);
  };
};

/** The addresses of a name that anybody can reach, as the system finds them. */
export const publicAddresses = Effect.fnUntraced(function* (host: string, family?: NetAddress.IpFamily) {
  const found = yield* (yield* Dns.Dns).lookup(host, family === undefined ? {} : { family });
  return found
    .map((address) => ({ address: NetAddress.formatIp(address), family: NetAddress.isIpv4Address(address) ? 4 : 6 }))
    .filter(({ address }) => isPublicAddress(address));
});
