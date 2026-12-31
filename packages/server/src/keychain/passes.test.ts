import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { makePasses } from "./passes.ts";

layer(NodeCrypto.layer)("a pass", (it) => {
  it.effect("is good for what it was made for, for two minutes from the proof", () =>
    Effect.gen(function* () {
      const passes = yield* makePasses();
      const { pass, lasts } = yield* passes.issue("a session, a card");
      yield* TestClock.adjust("119 seconds");
      expect(lasts).toBe(120_000);
      expect(yield* passes.isGood(pass, "a session, a card")).toBe(true);
      expect(yield* passes.isGood(pass, "a session, another card")).toBe(false);
      yield* TestClock.adjust("1 second");
      expect(yield* passes.isGood(pass, "a session, a card")).toBe(false);
    }),
  );

  it.effect("cannot be made, made longer, or taken from another server", () =>
    Effect.gen(function* () {
      const [passes, others] = [yield* makePasses(), yield* makePasses()];
      const { pass } = yield* passes.issue("a card");
      const later = new Uint8Array(8);
      new DataView(later.buffer).setFloat64(0, 1e15);
      const longer = `${Buffer.from(later).toString("base64url").slice(0, 10)}${pass.slice(10)}`;
      const all = ["", "AAAA", "not base64 !", longer, (yield* others.issue("a card")).pass];
      expect(yield* Effect.filter(all, (one) => passes.isGood(one, "a card"))).toEqual([]);
    }),
  );
});
