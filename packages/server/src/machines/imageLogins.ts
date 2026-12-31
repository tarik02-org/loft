import { credentialNameOf } from "@loft/domain/Credential";
import { isLoginFor, registryOf } from "@loft/domain/Image";
import { areBothSomewhere } from "@loft/domain/Zones";
import { ProviderError, unavailableBy } from "@loft/plugin/server/EnvironmentProvider";
import type { RegistryAccess } from "@loft/plugin/server/EnvironmentProvider";
import * as Effect from "effect/Effect";

import { Credentials } from "../credentials/Credentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import type { MachineRecord } from "../environments/MachineStore.ts";

const refused = (detail: string) => new ProviderError({ reason: "Refused", detail });

/** The logins of the keychain by which registries give images. Agents are asked nothing, and are not told of them. */
export const makeImageLogins = Effect.fn("makeImageLogins")(function* () {
  const credentials = yield* Credentials;
  const uses = yield* CredentialUses;

  /** The login that its template names, or else the one of its zones whose site is the registry. */
  const chosen = Effect.fnUntraced(function* ({
    zones,
    spec: { image, login },
  }: Pick<MachineRecord, "zones" | "spec">) {
    if (login !== undefined) {
      return login;
    }
    const [first, ...others] = (yield* credentials.list).filter(
      (one) => one.threadId === null && areBothSomewhere(one.zones, zones) && isLoginFor(one, image),
    );
    if (others.length > 0) {
      return yield* refused(`There are several logins for ${registryOf(image)}. Choose one in the template`);
    }
    return first?.ref;
  });

  return Effect.fn("imageLogins")(function* (record: Pick<MachineRecord, "name" | "zones" | "spec">) {
    const ref = yield* chosen(record);
    if (ref === undefined) {
      return undefined;
    }
    const value = yield* Effect.catchTags(credentials.read(ref), {
      NotFound: () => Effect.undefined,
      StoreUnavailable: (error) => Effect.fail(unavailableBy(error)),
    });
    if (value?._tag !== "Login") {
      return yield* refused(`The login ${credentialNameOf(ref)} for its image no longer exists`);
    }
    yield* uses.record(ref, { by: "environment", at: record.name });
    return { user: value.username, token: value.password } satisfies RegistryAccess;
  });
});
