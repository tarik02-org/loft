import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as KeyAgreement from "effect/crypto/KeyAgreement";
import * as KeyFormat from "effect/crypto/KeyFormat";
import { expect, it } from "@effect/vitest";

import { encryptFor } from "./webPush.ts";

const decoded = (text: string) => Effect.fromResult(Base64Url.decode(text));

it.live("encrypts as the example of RFC 8291, appendix A, does", () =>
  Effect.gen(function* () {
    const sealed = yield* Effect.gen(function* () {
      const point = yield* decoded(
        "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
      );
      const sender = {
        publicKey: yield* KeyAgreement.publicKey(KeyAgreement.ecdhP256, point),
        privateKey: yield* KeyFormat.decodePrivate(KeyFormat.jwk, KeyAgreement.ecdhP256, {
          kty: "EC",
          crv: "P-256",
          d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
          x: Base64Url.encode(point.slice(1, 33)),
          y: Base64Url.encode(point.slice(33)),
        }),
      };
      return yield* encryptFor(
        {
          p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
          auth: "BTBZMqHH6r4Tts7J_aSIgg",
        },
        "When I grow up, I want to be a watermelon",
        { sender, salt: yield* decoded("DGv6ra1nlYgDCS1FRnbzlw") },
      );
    }).pipe(Effect.provide(NodeCrypto.layer));
    expect(Base64Url.encode(sealed)).toBe(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
    );
  }),
);
