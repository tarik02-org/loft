import type { CredentialRef } from "@loft/domain/Credential";
import type { Environment } from "@loft/domain/Environment";
import { areBothSomewhere } from "@loft/domain/Zones";
import { CredentialMissing } from "@loft/plugin/server/Keychain";
import type { Keychain } from "@loft/plugin/server/Keychain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { CredentialUses } from "../credentials/CredentialUses.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { ONLY_SIGNING_IN, serveAgent } from "../credentials/SshAgent.ts";
import { KeyForwarding } from "../environments/KeyForwarding.ts";
import { Machines } from "../machines/Machines.ts";

/** For a connection that was lost just as the program ended. */
const ONCE_MORE = { times: 5, schedule: Schedule.spaced(Duration.seconds(5)) };

/** Keys of SSH for a program of a plugin, as commands of agents have them: they stay here, and an agent signs. */
export const makeLentKeys = Effect.fn("makeLentKeys")(function* () {
  const places = yield* CredentialPlaces;
  const uses = yield* CredentialUses;
  const forwarding = yield* KeyForwarding;
  const machines = yield* Machines;

  const keysFor = Effect.fn("Keychain.keysFor")(function* (environment: Environment) {
    // Nobody is asked about hosts while a plugin has one, so whatever agents have brought into a sandbox could use it.
    if (environment.target._tag === "Made" || !(yield* machines.gives(environment)).includes("agent")) {
      return undefined;
    }
    return (yield* places.all)
      .filter(
        ({ kind, threadId, zones }) =>
          kind === "ssh" && threadId === null && areBothSomewhere(zones, environment.zones),
      )
      .map(({ ref, description }) => ({ ref, description }));
  });

  return (plugin: string) =>
    ({
      keysFor,
      lend: Effect.fn("Keychain.lend")(function* (ref: CredentialRef, environment: Environment) {
        const missing = (detail: string) => new CredentialMissing({ ref, detail });
        const isTheirs = (yield* keysFor(environment))?.some((one) => one.ref === ref) === true;
        if (!isTheirs) {
          return yield* missing(`${ref} isn't a key for ${environment.name}`);
        }
        const value = yield* Effect.catchTag(
          places.current(ref),
          ["NotFound", "StoreUnavailable", "NoToken", "PlaceClosed"],
          ({ message }) => missing(message),
        );
        if (value._tag !== "Ssh") {
          return yield* missing(`${ref} isn't an SSH key`);
        }
        yield* uses.record(ref, { by: "plugin", at: plugin });
        const socket = yield* Effect.acquireRelease(forwarding.makeSocket(environment), (made) =>
          Effect.ignore(Effect.retry(forwarding.removeSocket(environment, made), ONCE_MORE)),
        );
        const keys = Effect.succeed([{ name: ref, key: value.privateKey }]);
        yield* forwarding.offer(environment, { socket, serve: (path) => serveAgent(path, keys, ONLY_SIGNING_IN) });
        return socket;
      }),
    }) satisfies Partial<Keychain["Service"]>;
});
