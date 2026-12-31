import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { hostsIn } from "../src/server/sshConfig.ts";

const found = Effect.fnUntraced(function* (text: string) {
  return new Map((yield* hostsIn(text)).map(({ name, ...host }) => [name, host]));
});
const plain = { port: 22, user: null, jumps: [], keyFile: null, whyNot: null };

it.effect("has each host as ssh would reach it, with what patterns say of it", () =>
  Effect.gen(function* () {
    const hosts = yield* found(`
      Host bastion
        HostName bastion.tides.example
        Port 2222
      Host web-1 web-2
        HostName %h.internal
        ProxyJump bastion
        IdentityFile ~/.ssh/tides
      Host *.internal !secret
        User nobody
      Host *
        User deploy
        IdentityFile ~/.ssh/id_ed25519
    `);
    expect([...hosts.keys()]).toEqual(["bastion", "web-1", "web-2"]);
    expect(hosts.get("bastion")).toEqual({
      ...plain,
      address: "bastion.tides.example",
      port: 2222,
      user: "deploy",
      keyFile: "~/.ssh/id_ed25519",
    });
    expect(hosts.get("web-2")).toEqual({
      ...plain,
      address: "web-2.internal",
      user: "deploy",
      jumps: ["bastion"],
      keyFile: "~/.ssh/tides",
    });
  }),
);

it.effect("makes hosts of those that are only on the way, in its order", () =>
  Effect.gen(function* () {
    const hosts = yield* found("Host db\n  ProxyJump gate@10.0.0.1:2200,[fd00::2]:22\nHost web\n  ProxyJump none");
    expect(hosts.get("db")?.jumps.map((name) => hosts.get(name))).toEqual([
      { ...plain, address: "10.0.0.1", port: 2200, user: "gate" },
      { ...plain, address: "fd00::2" },
    ]);
    expect(hosts.get("web")).toEqual({ ...plain, address: "web" });
  }),
);

it.effect("has the whole way, also where a host on it has one of its own, as ssh goes it", () =>
  Effect.gen(function* () {
    const hosts = yield* found(`
      Host gate
      Host bastion
        ProxyJump gate
      Host far
        ProxyJump nimbus
      Host web
        ProxyJump bastion,far
      Host db
        ProxyJump web
      Host ring-a
        ProxyJump ring-b
      Host ring-b
        ProxyJump ring-a
    `);
    const way = (name: string) => hosts.get(name)?.jumps;
    expect(way("bastion")).toEqual(["gate"]);
    // To `far` it goes from `bastion`, and not through `nimbus`.
    expect(way("web")).toEqual(["gate", "bastion", "far"]);
    expect(way("db")).toEqual(["gate", "bastion", "far", "web"]);
    expect(way("ring-a")).toEqual(["ring-b"]);
  }),
);

it.effect("says of a host why it cannot be had, and gives a name to one whose own has other signs", () =>
  Effect.gen(function* () {
    const hosts = yield* found("Host cloud\n  ProxyCommand cloud-tunnel %h\nHost ops@router\n  HostName 192.168.7.1");
    expect(hosts.get("cloud")?.whyNot).toContain("ProxyCommand");
    expect(hosts.get("ops-router")).toEqual({ ...plain, address: "192.168.7.1" });
  }),
);

it.effect("runs nothing that is in it", () =>
  Effect.gen(function* () {
    const hosts = yield* found('Match exec "exit 0"\n  User wrong\nHost web\n  HostName 10.0.4.11');
    expect(hosts.get("web")?.user).toBeNull();
  }),
);

it.effect("says so where there is no host in it", () =>
  Effect.gen(function* () {
    expect((yield* Effect.flip(hostsIn("Host *\n  User deploy"))).message).toBe("There is no host in it");
  }),
);
