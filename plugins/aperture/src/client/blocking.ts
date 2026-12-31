import type { Blocked } from "../Way.ts";

const isSame = (one: Blocked, other: Blocked): boolean =>
  one.browserId === other.browserId && one.host === other.host && one.port === other.port;

/** Each once, with the latest word about it, until it goes again. */
export const withBlocked = (all: ReadonlyArray<Blocked>, one: Blocked): ReadonlyArray<Blocked> => [
  ...all.filter((other) => !isSame(one, other)),
  ...(one.why === null ? [] : [one]),
];

/** What stands in the way of the page itself, and not of something in it. */
export function blockedPage(address: string, all: ReadonlyArray<Blocked>): Blocked | undefined {
  const { hostname, port, protocol } = URL.parse(address) ?? {};
  const number = port === "" ? (protocol === "https:" ? 443 : 80) : Number(port);
  return all.find((one) => one.host === hostname && one.port === number);
}
