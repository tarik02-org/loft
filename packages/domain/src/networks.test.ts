import { describe, expect, it } from "vite-plus/test";

import { isAddress, isLoopbackAddress, isPrivateAddress, isPublicAddress, ownNetwork } from "./networks.ts";

const PUBLIC = { isPublic: true, isPrivate: false, isLoopback: false };
const PRIVATE = { isPublic: false, isPrivate: true, isLoopback: false };
const LOOPBACK = { isPublic: false, isPrivate: true, isLoopback: true };
/** On no internet, and in nobody's own network either. */
const NEITHER = { isPublic: false, isPrivate: false, isLoopback: false };

describe("where an address leads", () => {
  it.each([
    ["1.1.1.1", PUBLIC],
    ["9.255.255.255", PUBLIC],
    ["11.0.0.0", PUBLIC],
    ["100.63.255.255", PUBLIC],
    ["100.128.0.0", PUBLIC],
    ["169.253.255.255", PUBLIC],
    ["172.15.255.255", PUBLIC],
    ["172.32.0.0", PUBLIC],
    ["192.167.255.255", PUBLIC],
    ["192.169.0.0", PUBLIC],
    ["223.255.255.255", PUBLIC],
    ["2606:4700:4700::1111", PUBLIC],
    ["[2606:4700:4700::1111]", PUBLIC],

    ["127.0.0.1", LOOPBACK],
    ["127.255.255.255", LOOPBACK],
    ["::1", LOOPBACK],
    ["[::1]", LOOPBACK],
    ["0:0:0:0:0:0:0:1", LOOPBACK],

    ["10.0.0.0", PRIVATE],
    ["10.255.255.255", PRIVATE],
    ["172.16.0.0", PRIVATE],
    ["172.31.255.255", PRIVATE],
    ["192.168.0.0", PRIVATE],
    ["192.168.255.255", PRIVATE],
    // Between a provider and its customers, and what Tailscale gives.
    ["100.64.0.0", PRIVATE],
    ["100.127.255.255", PRIVATE],
    // Link-local. Clouds answer with secrets at the second one.
    ["169.254.0.0", PRIVATE],
    ["169.254.169.254", PRIVATE],
    ["fe80::1", PRIVATE],
    ["febf::1", PRIVATE],
    ["fc00::1", PRIVATE],
    ["fd00::1", PRIVATE],
    ["[FD00::1]", PRIVATE],

    // This machine on some systems, and an error on others.
    ["0.0.0.0", NEITHER],
    ["0.1.2.3", NEITHER],
    ["::", NEITHER],
    ["192.0.0.1", NEITHER],
    ["192.0.2.1", NEITHER],
    ["198.18.0.1", NEITHER],
    ["198.51.100.1", NEITHER],
    ["203.0.113.1", NEITHER],
    ["224.0.0.1", NEITHER],
    ["255.255.255.255", NEITHER],
    ["ff02::1", NEITHER],
    ["2001:db8::1", NEITHER],
    ["3fff::1", NEITHER],

    // IPv4 within IPv6: mapped, translated, and through the tunnels 6to4 and Teredo.
    ["::ffff:127.0.0.1", LOOPBACK],
    ["::ffff:7f00:1", LOOPBACK],
    ["::ffff:10.0.0.1", PRIVATE],
    ["::ffff:169.254.169.254", PRIVATE],
    ["::ffff:1.1.1.1", NEITHER],
    ["::127.0.0.1", NEITHER],
    ["64:ff9b::7f00:1", NEITHER],
    ["64:ff9b:1::a00:1", NEITHER],
    ["2002:7f00:1::", NEITHER],
    ["2001:0:4136:e378:8000:63bf:3fff:fdd2", NEITHER],

    // Read by nobody the same way.
    ["fe80::1%en0", NEITHER],
    ["1:2:3", NEITHER],
  ] as const)("%s", (address, expected) => {
    expect(isAddress(address)).toBe(true);
    expect({
      isPublic: isPublicAddress(address),
      isPrivate: isPrivateAddress(address),
      isLoopback: isLoopbackAddress(address),
    }).toEqual(expected);
  });

  it.each(["localhost", "nas", "loft.example.com", "10.example.com", "127.0.0.1.example.com", "192.168.1", "fd00", ""])(
    "%j is a name",
    (name) => {
      expect([isAddress, isPublicAddress, isPrivateAddress, isLoopbackAddress].map((is) => is(name))).toEqual([
        false,
        false,
        false,
        false,
      ]);
    },
  );
});

it.each([
  ["2001:db8:1:2::1", "2001:db8:1:2:3::9", true],
  ["2001:db8::1", "2001:db8::2", true],
  ["2001:db8::a:b:c:d", "2001:db8::e:f:1:2", true],
  ["2001:db8:0:0:1::", "2001:db8::1", true],
  ["2001:db8::1", "2001:db8:0:1::1", false],
  ["2001:db8:1:2::1", "2001:db8:1:3::1", false],
  ["192.0.2.1", "192.0.2.1", true],
  ["192.0.2.1", "192.0.2.2", false],
  ["::ffff:192.0.2.1", "192.0.2.1", true],
  ["::ffff:192.0.2.1", "::ffff:192.0.2.2", false],
  ["", "", true],
  ["fe80::1%en0", "192.0.2.1", false],
])("whether %s and %s are of one customer", (one, other, isSame) => {
  expect(ownNetwork(one) === ownNetwork(other)).toBe(isSame);
});
