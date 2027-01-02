import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Catalog } from "../../../src/catalog/Catalog.ts";
import { CredentialPlaces } from "../../../src/credentials/CredentialPlaces.ts";
import { Credentials } from "../../../src/credentials/Credentials.ts";
import { CredentialUses } from "../../../src/credentials/CredentialUses.ts";
import { GivenCredentials } from "../../../src/credentials/GivenCredentials.ts";
import { makeGivenCredentials } from "../../../src/credentials/GivenCredentialsLive.ts";
import { Attachments } from "../../../src/files/Attachments.ts";
import { makeAccessHere } from "./accessHere.ts";
import { credentialsHere } from "./credentialsHere.ts";
import { SiteHere } from "./siteHere.ts";

/** The keychain beside who may do what, all of it over stores in memory; a zone with a project, and a thread there. */
export const makeKeychainHere = Effect.gen(function* () {
  const access = yield* makeAccessHere();
  const context = yield* Layer.build(
    Layer.effect(GivenCredentials, makeGivenCredentials(access.given)).pipe(
      Layer.provideMerge(credentialsHere({ zones: access.zones })),
      Layer.provideMerge(
        Layer.mergeAll(
          SiteHere,
          Layer.mock(Attachments, { claim: () => Effect.succeed([]) }),
          Layer.mock(Catalog, {
            environments: Effect.succeed([]),
            zones: Effect.sync(() =>
              [...access.zones].map((id) => ({ id, name: `zone ${id}`, isUsual: false, settings: {} })),
            ),
          }),
        ),
      ),
      Layer.provideMerge(Layer.succeedContext(access.context)),
    ),
  );
  const zoneId = yield* access.zone;
  const projectId = yield* access.project({ zoneId });
  return {
    ...access,
    context,
    credentials: Context.get(context, Credentials),
    grants: Context.get(context, GivenCredentials),
    places: Context.get(context, CredentialPlaces),
    credentialUses: Context.get(context, CredentialUses),
    zoneId,
    projectId,
    threadId: yield* access.thread(projectId),
    /** A thread of a project of its own, in this zone or in none. */
    threadIn: (zone?: ZoneId): Effect.Effect<ThreadId> =>
      Effect.flatMap(access.project(zone === undefined ? {} : { zoneId: zone }), access.thread),
  };
});
export type KeychainHere = Effect.Success<typeof makeKeychainHere>;
