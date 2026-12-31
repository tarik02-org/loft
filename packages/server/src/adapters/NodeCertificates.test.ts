import { X509Certificate } from "node:crypto";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { Certificates } from "../secrets/Certificates.ts";
import * as NodeCertificates from "./NodeCertificates.ts";

const read = (certificate: string) => new X509Certificate(certificate);
const keyOf = (certificate: string) => read(certificate).publicKey;

it.live("has the key before sign for the next one, and nobody else for that", () =>
  Effect.gen(function* () {
    const { make, makeAfter } = yield* Certificates;
    const [first, stranger] = [yield* make, yield* make];
    const second = yield* makeAfter(first.key);
    const third = yield* makeAfter(second.key);
    for (const [one, before] of [
      [second, first],
      [third, second],
    ] as const) {
      for (const certificate of [one.certificate, one.signer]) {
        expect(read(certificate).verify(keyOf(before.certificate))).toBe(true);
        expect(read(certificate).verify(keyOf(stranger.certificate))).toBe(false);
      }
      expect(keyOf(one.signer).equals(keyOf(one.certificate))).toBe(true);
      expect([read(one.certificate).ca, read(one.signer).ca]).toEqual([false, true]);
    }
  }).pipe(Effect.provide(NodeCertificates.layer)),
);
