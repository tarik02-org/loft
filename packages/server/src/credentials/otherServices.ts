import { addressOf, isOtherService, OTHER_SERVICE, ServiceId } from "@loft/domain/Connection";
import type { OtherService } from "@loft/domain/Connection";
import type { SignInService } from "@loft/plugin/server/SignInService";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";

import { ConnectionStore } from "./ConnectionStore.ts";

/** A service, and how a person described it if no plugin did. */
export interface DescribedService extends SignInService {
  readonly other?: OtherService;
}

/** The only way to sign in to one. */
const OTHER_METHOD = "oauth";

const LENGTH = 24;

/** Its ID is made from its addresses: the secrets of its apps are bound to that, and so go nowhere else, nor do tokens. */
const otherServiceId = Effect.fnUntraced(function* ({
  authorize,
  token,
  who,
}: Pick<OtherService, "authorize" | "token" | "who">) {
  const digest = yield* Digest.Digest;
  const hash = yield* Effect.orDie(
    digest.digestHex(
      Digest.sha256,
      new TextEncoder().encode([authorize, token, ...(who === null ? [] : [who.at])].join(" ")),
    ),
  );
  return ServiceId.make(`${OTHER_SERVICE}${hash.slice(0, LENGTH)}`);
});

/** As a plugin would describe it. */
const describedAs = (id: ServiceId, other: OtherService): DescribedService => ({
  id,
  name: other.name,
  // Where a person signs in, by which they know it.
  address: addressOf(new URL(other.authorize).origin) ?? other.authorize,
  isElsewhere: false,
  methods: [
    {
      _tag: "OAuth",
      id: OTHER_METHOD,
      name: "On its page",
      hint: "",
      ...(other.who === null ? {} : { who: other.who }),
      authorize: other.authorize,
      token: other.token,
      scopes: other.scopes,
      pkce: other.pkce,
      // One that gives no new refresh token has the old one go on, as the specification says.
      rotates: false,
      client: { secretIn: other.secretIn, needsSecret: false },
    },
  ],
  other,
});

/** Services that no plugin knows. A person says where one signs in to them, and how. */
export const makeOtherServices = Effect.fn("makeOtherServices")(function* () {
  const store = yield* ConnectionStore;
  const digest = yield* Digest.Digest;
  const idOf = (other: OtherService) => Effect.provideService(otherServiceId(other), Digest.Digest, digest);

  return {
    /** Also those that have no app yet, or none any more. */
    all: store.others.pipe(
      Effect.flatMap(
        Effect.filter(({ id, other }) => Effect.map(idOf(other), (made) => made === id && isOtherService(id))),
      ),
      Effect.map((all) => all.map(({ id, other }) => describedAs(id, other))),
    ),
    used: store.usedOthers,
    save: Effect.fn("OtherServices.save")(function* (other: OtherService) {
      const id = yield* idOf(other);
      yield* store.saveOther({ id, other });
      return describedAs(id, other);
    }),
  };
});
