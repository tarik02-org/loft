import type { Environment } from "@loft/domain/Environment";
import { PortClosed } from "@loft/plugin/server/PortConnection";
import type { HostPort } from "@loft/plugin/server/PortConnection";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ComputerLinks } from "./ComputerLinks.ts";
import { EnvironmentPorts } from "./EnvironmentPorts.ts";
import { unavailable, unreachable } from "./failures.ts";
import { mayBeUsed } from "./mayBeUsed.ts";
import { connectLocally, reachLocally } from "./localPort.ts";
import { makeMadeMachine } from "./madeMachine.ts";
import { makeSshPorts } from "./sshPorts.ts";

const NOT_YET = "ports there can't be reached yet";
const NO_WAY_OUT = "nothing can go out through it yet";

export const makeEnvironmentPorts = Effect.fn("makeEnvironmentPorts")(function* () {
  const computers = yield* ComputerLinks;
  const madeMachine = yield* makeMadeMachine;
  const ssh = yield* makeSshPorts();
  return EnvironmentPorts.of({
    connect: Effect.fn("EnvironmentPorts.connect")(function* (environment: Environment, port: number) {
      const { target } = environment;
      yield* mayBeUsed(environment);
      switch (target._tag) {
        case "Local":
          return yield* Effect.catchTag(connectLocally(port), "SocketError", () => new PortClosed({ port }));
        case "Ssh":
          return yield* ssh.ofServer({ ...environment, target }, port);
        case "Made": {
          const { provider, ref } = yield* madeMachine(environment);
          return yield* provider.connect === undefined
            ? unavailable(environment, "Unreachable", NOT_YET)
            : Effect.catchTag(provider.connect(ref, port), "ProviderError", (error) =>
                Effect.fail(unreachable(environment)(error)),
              );
        }
        case "Computer":
          return yield* computers.connect(environment, port);
      }
    }),
    reach: Effect.fn("EnvironmentPorts.reach")(function* (environment: Environment, to: HostPort) {
      const { target } = environment;
      yield* mayBeUsed(environment);
      switch (target._tag) {
        case "Local":
          return yield* reachLocally(to);
        case "Ssh":
          return yield* ssh.through({ ...environment, target }, to);
        case "Made": {
          const { provider, ref } = yield* madeMachine(environment);
          return yield* provider.reach === undefined
            ? unavailable(environment, "Unreachable", NO_WAY_OUT)
            : Effect.catchTag(provider.reach(ref, to), "ProviderError", (error) =>
                Effect.fail(unreachable(environment)(error)),
              );
        }
        case "Computer":
          return yield* computers.reach(environment, to);
      }
    }),
  });
});

export const EnvironmentPortsLive = Layer.effect(EnvironmentPorts, makeEnvironmentPorts());
