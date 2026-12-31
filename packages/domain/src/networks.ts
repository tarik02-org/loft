import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as IpNetwork from "effect/net/IpNetwork";
import * as NetAddress from "effect/net/NetAddress";

// Where addresses lead. Hosts are taken as a `URL` or a resolver writes them, with or without the brackets of IPv6. A
// name is no address, whatever it begins with: `10.example.com` is somewhere on the internet.

const networks = (...written: ReadonlyArray<string>) => written.map(IpNetwork.fromStringUnsafe);
const isIn = (all: ReadonlyArray<IpNetwork.IpNetwork>, address: NetAddress.IpAddress): boolean =>
  all.some((network) => IpNetwork.contains(network, address));

/** All of IPv4, and what of IPv6 is given out: not what has an address of IPv4 within it, but for the tunnels below. */
const GLOBAL = networks("0.0.0.0/0", "2000::/3");
/** What of that is not public, by IANA's registries of special addresses. */
const SPECIAL = networks(
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/3",
  "2001::/23",
  "2001:db8::/32",
  "2002::/16",
  "3fff::/20",
);
/** What providers have between them and their customers, and Tailscale between machines. */
const SHARED = networks("100.64.0.0/10");

/** Only what looks like one is read: each failure makes an error, and lists of logins have thousands of names. */
const addressOf = (host: string): Option.Option<NetAddress.IpAddress> =>
  /^[\d.]+$|:/.test(host) ? Result.getSuccess(NetAddress.ipFromString(host.replace(/^\[|\]$/g, ""))) : Option.none();

/** Also one that cannot be read, such as with a zone: nothing but an address has a colon. */
export const isAddress = (host: string): boolean => host.includes(":") || Option.isSome(addressOf(host));

/**
 * Whether it is an address that anybody on the internet can reach. What is not known to be one is none: names, and
 * addresses of IPv4 that are written as IPv6, whatever they are.
 */
export const isPublicAddress = (host: string): boolean =>
  Option.exists(addressOf(host), (address) => isIn(GLOBAL, address) && !isIn(SPECIAL, address));

export const isLoopbackAddress = (host: string): boolean =>
  Option.exists(addressOf(host), (address) => NetAddress.isLoopback(NetAddress.toCanonical(address)));

/** Whether a host is always this machine: `localhost`, and names under it, are. */
export const isThisMachine = (host: string): boolean =>
  isAddress(host) ? isLoopbackAddress(host) : /(?:^|\.)localhost$/.test(host);

/**
 * Whether it is an address of a network that somebody has for themselves. That is less than what is not public: a tunnel
 * leads over the internet, so nobody may take it for a way that is safe.
 */
export const isPrivateAddress = (host: string): boolean =>
  Option.exists(addressOf(host), (written) => {
    const address = NetAddress.toCanonical(written);
    return (
      NetAddress.isLoopback(address) ||
      NetAddress.isLinkLocal(address) ||
      (NetAddress.isIpv4Address(address)
        ? NetAddress.isPrivate(address) || isIn(SHARED, address)
        : NetAddress.isUniqueLocal(address))
    );
  });

/** How much of IPv6 one customer has at least. */
const CUSTOMER = 64;

/** The network whose addresses are all one's own: a single address of IPv4. What is none is told as it is. */
export const ownNetwork = (host: string): string =>
  Option.match(addressOf(host), {
    onNone: () => host,
    onSome: (written) => {
      const address = NetAddress.toCanonical(written);
      return IpNetwork.format(IpNetwork.fromAddressUnsafe(address, NetAddress.isIpv4Address(address) ? 32 : CUSTOMER));
    },
  });
