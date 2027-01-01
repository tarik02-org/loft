import { isOfProject, plainNameOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import { isIn } from "@loft/domain/Zones";
import { CredentialMissing } from "@loft/plugin/server/Keychain";
import type { Keychain } from "@loft/plugin/server/Keychain";
import * as Effect from "effect/Effect";

import { Connections } from "../credentials/Connections.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { isTellable, secretOf } from "../credentials/value.ts";
import { SshIdentities } from "../environments/SshIdentities.ts";
import { Projects } from "../projects/Projects.ts";

/** Those are for one project, and what a plugin has is for whole zones. */
const mustBeShared = (ref: CredentialRef) =>
  isOfProject(ref)
    ? new CredentialMissing({ ref, detail: `${plainNameOf(ref)} belongs to one project, and only that can use it` })
    : Effect.void;
const goneFrom = (ref: CredentialRef) =>
  new CredentialMissing({ ref, detail: `The credential ${ref} no longer exists` });

/** The credentials as each plugin has them: what it uses is written down with its name. */
export const makePluginCredentials = Effect.fn("makePluginCredentials")(function* () {
  const connections = yield* Connections;
  const credentials = yield* Credentials;
  const places = yield* CredentialPlaces;
  const uses = yield* CredentialUses;
  const projects = yield* Projects;
  const identities = yield* SshIdentities;

  const isFor = Effect.fn("Keychain.isFor")(
    function* (ref: CredentialRef, id: ProjectId) {
      const { zoneId } = yield* projects.get(id);
      const credential = (yield* credentials.list).find((one) => one.ref === ref);
      return credential !== undefined && isIn(credential.zones, zoneId);
    },
    Effect.orElseSucceed(() => false),
  );

  return (plugin: string) =>
    ({
      isFor,
      about: Effect.fn("Keychain.about")(function* (ref: CredentialRef) {
        yield* mustBeShared(ref);
        const found = (yield* places.all).find((one) => one.ref === ref);
        return found === undefined ? yield* goneFrom(ref) : { kind: found.kind, zones: found.zones };
      }),
      agent: Effect.fn("Keychain.agent")(function* (ref: CredentialRef) {
        yield* mustBeShared(ref);
        const { identityAgent, identityFile } = yield* Effect.catchTag(
          identities.agentOf(ref),
          "NotSigning",
          ({ detail }) => new CredentialMissing({ ref, detail }),
        );
        yield* uses.record(ref, { by: "plugin", at: plugin });
        return { socket: identityAgent, publicKey: identityFile };
      }),
      read: Effect.fn("Keychain.read")(function* (ref: CredentialRef, threadId?: ThreadId) {
        yield* mustBeShared(ref);
        const value = yield* credentials
          .current(ref)
          .pipe(
            Effect.catchTag(["NotFound", "NoToken", "StoreUnavailable"], ({ _tag, message }) =>
              Effect.fail(_tag === "NotFound" ? goneFrom(ref) : new CredentialMissing({ ref, detail: message })),
            ),
          );
        if (!isTellable(value)) {
          return yield* new CredentialMissing({
            ref,
            detail: `${ref} is a key for signing or opening files, not a token`,
          });
        }
        yield* uses.record(ref, { by: "plugin", at: plugin, threadId });
        const connection = (yield* connections.get(ref)) ?? null;
        return { token: secretOf(value), username: value._tag === "Login" ? value.username : null, connection };
      }),
    }) satisfies Partial<Keychain["Service"]>;
});
