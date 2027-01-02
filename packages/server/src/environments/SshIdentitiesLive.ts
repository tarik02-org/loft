import type { CredentialRef } from "@loft/domain/Credential";
import type * as Environment from "@loft/domain/Environment";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";

import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { agentIn, makeAgentFolder, ONLY_SIGNING_IN, serveAgent } from "../credentials/SshAgent.ts";
import { unreachable } from "./failures.ts";
import { NotSigning, SshIdentities } from "./SshIdentities.ts";

export const makeSshIdentities = Effect.fn("makeSshIdentities")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const places = yield* CredentialPlaces;
  const uses = yield* CredentialUses;

  /** One agent for each key that environments are reached with. It asks for the key whenever ssh does. */
  const signers = yield* RcMap.make({
    lookup: Effect.fnUntraced(function* (ref: CredentialRef) {
      const agent = agentIn(yield* makeAgentFolder(fs));
      const key = Effect.map(places.current(ref), (value) =>
        value._tag === "Ssh" ? [{ name: ref, key: value.privateKey }] : [],
      );
      yield* serveAgent(
        agent.socket,
        Effect.orElseSucceed(key, () => []),
        ONLY_SIGNING_IN,
      );
      return agent;
    }),
    idleTimeToLive: Duration.infinity,
  });

  const agentOf = Effect.fn("SshIdentities.agentOf")(
    function* (ref: CredentialRef) {
      const value = yield* places.current(ref);
      if (value._tag !== "Ssh") {
        return yield* new NotSigning({ detail: `${ref} isn't an SSH key` });
      }
      const { socket, publicKey, keep } = yield* Effect.scoped(RcMap.get(signers, ref)).pipe(
        // One that did not start is not kept, as it may the next time.
        Effect.tapError(() => RcMap.invalidate(signers, ref)),
      );
      yield* keep(fs, value.publicKey);
      return { identityAgent: socket, identityFile: publicKey };
    },
    Effect.catchTag(
      ["NotFound", "StoreUnavailable", "NoToken", "PlaceClosed", "PlatformError", "AgentNotServed"],
      ({ message }) => new NotSigning({ detail: message }),
    ),
  );

  const signIn = Effect.fn("SshIdentities.signIn")(function* (
    environment: Environment.Environment,
    ref: CredentialRef,
  ) {
    const found = yield* Effect.catchTag(agentOf(ref), "NotSigning", unreachable(environment));
    yield* uses.record(ref, { by: "environment", at: environment.name });
    return found;
  });

  return SshIdentities.of({ agentOf, signIn });
});

export const SshIdentitiesLive = Layer.effect(SshIdentities, makeSshIdentities());
