import { expect, it } from "@effect/vitest";
import { NO_ZONE } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";

import { HostId } from "../src/Host.ts";
import { connectTo } from "../src/server/NodeSsh.ts";

const hopTo = (name: string) => ({
  host: {
    id: HostId.make(name),
    name,
    address: "127.0.0.1",
    // Nobody listens there.
    port: 1,
    user: "deploy",
    credential: null,
    key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIP9TuQL0ulDCYPCW4",
    group: null,
    about: "",
    zones: NO_ZONE,
    jumpIds: [],
  },
  signIn: { password: undefined, how: { _tag: "Password" as const } },
});

it.live("says which host on the way did not answer, and for which one that was", () =>
  Effect.gen(function* () {
    const [alone, behind] = [
      yield* Effect.flip(connectTo([hopTo("gate")])),
      yield* Effect.flip(connectTo([hopTo("gate"), hopTo("yard"), hopTo("web")])),
    ];
    expect(alone.detail).toMatch(/^gate: .*ECONNREFUSED/);
    expect(behind.detail).toMatch(
      /^web is reached through gate, and Loft got no further than that: gate: .*ECONNREFUSED/,
    );
  }).pipe(Effect.scoped),
);
