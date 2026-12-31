import { OWN_STORE } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { NO_ZONE } from "@loft/domain/Zones";
import { inBucket, makeS3 } from "@loft/plugin-s3/testing/s3Server";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Effect from "effect/Effect";

import { makeKeychain } from "../../../src/keychain/keychain.ts";

let logins = 0;
/** A bucket over the network, and the login that the server has for it. */
export const bucket = Effect.gen(function* () {
  const { objects, answer } = makeS3();
  const endpoint = yield* serveHere(answer);
  const credential: CredentialRef = yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: `bucket-${(logins += 1)}`,
    description: "",
    zones: NO_ZONE,
    value: { _tag: "Login", username: "AKID", password: "secret" },
  });
  return {
    place: inBucket({ endpoint, region: "auto", bucket: "box", prefix: "loft/" }, credential),
    objects,
    credential,
  };
});
