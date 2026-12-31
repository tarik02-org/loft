import type { Missed, PortHere, PortsHere } from "../Port.ts";
import { readAddress } from "../Port.ts";

/** What a page is of, if it is one of an environment. */
export interface LedPage {
  readonly at: PortsHere;
  readonly number: number;
  /** What is known of the port; nothing if nobody listens there and nobody has opened it. */
  readonly port: PortHere | undefined;
  /** Whether it is there under a name that is somebody else's by rights. */
  readonly isReplaced: boolean;
}

const isLoopback = (host: string): boolean => host === "localhost" || host === "[::1]" || /^127\.[0-9.]+$/.test(host);

/** Whether an address that stands for a port is about this page. */
function isAbout(address: string, { protocol, hostname, port }: URL): boolean {
  const parts = readAddress(address);
  if (parts === undefined) {
    return false;
  }
  const isSecure = protocol === "https:";
  const { scheme = parts.port === undefined ? undefined : "http", name } = parts;
  const usual = isSecure ? 443 : 80;
  return (
    (scheme === undefined || scheme === (isSecure ? "https" : "http")) &&
    (name.startsWith("*.") ? hostname.endsWith(name.slice(1)) : hostname === name) &&
    (parts.port ?? usual) === (port === "" ? usual : Number(port))
  );
}

/** The port of an environment that a page's address leads to in the browsers of a project. */
export function ledPage(address: string, all: ReadonlyArray<PortsHere>): LedPage | undefined {
  const url = URL.parse(address);
  if (url === null || !/^https?:$/.test(url.protocol)) {
    return undefined;
  }
  const { hostname, port, protocol } = url;
  const at = isLoopback(hostname)
    ? all.find(({ isMain }) => isMain)
    : all.find(({ name }) => hostname === `${name}.localhost`);
  if (at !== undefined) {
    const number = port === "" ? (protocol === "https:" ? 443 : 80) : Number(port);
    return { at, number, port: at.ports.find((one) => one.port === number), isReplaced: false };
  }
  // A name by itself counts before all that is below another.
  const found = all
    .flatMap((one) => one.ports.flatMap((it) => it.addresses.map((led) => ({ at: one, port: it, led }))))
    .filter(({ led }) => isAbout(led, url))
    .toSorted((one, other) => Number(one.led.includes("*")) - Number(other.led.includes("*")))[0];
  return found && { at: found.at, number: found.port.port, port: found.port, isReplaced: true };
}

export const mayGo = (port: PortHere | undefined): boolean => port !== undefined && (port.isOwn || port.isOpen);

/** Whether an address is one of an environment by its name, wherever that is. */
export function isOfEnvironment(address: string): boolean {
  const url = URL.parse(address);
  return (
    url !== null && /^https?:$/.test(url.protocol) && (isLoopback(url.hostname) || url.hostname.endsWith(".localhost"))
  );
}

/** Where a port is opened first: by `localhost` on the main environment, and by its name on others. */
export const addressOf = ({ name, isMain }: PortsHere, port: number): string =>
  `http://${isMain ? "localhost" : `${name}.localhost`}:${port}/`;

/** What a page wanted in vain, with when that was heard here, in milliseconds since the epoch. */
export interface HeardMissed extends Missed {
  readonly at: number;
}
/** A look at the ports that was over so long after may have begun before. */
const LOOKING_MILLISECONDS = 1500;
/** Whether a look at the ports, by when it was over, knows more than that failure did. */
export const isNewer = (lookedAt: number, { at }: HeardMissed): boolean => lookedAt - at > LOOKING_MILLISECONDS;

const keyOf = ({ browserId, name, port }: Missed): string => `${browserId} ${name} ${port}`;
/** Each once, with the latest word about it. */
export const withMissed = (all: ReadonlyArray<HeardMissed>, one: HeardMissed): ReadonlyArray<HeardMissed> => [
  ...all.filter((other) => keyOf(other) !== keyOf(one)),
  one,
];
export const isSame = (one: Missed, other: Missed): boolean => keyOf(one) === keyOf(other);
