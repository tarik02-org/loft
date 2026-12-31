import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { expect, layer } from "@effect/vitest";

import { DataDirectory } from "../site/DataDirectory.ts";
import { issueOwnSignIn, redeemOwnSignIn } from "./ownSignIn.ts";

const Folder = Layer.effect(
  DataDirectory,
  Effect.map(
    Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()),
    (path) => ({ path }),
  ),
);

layer(Layer.provideMerge(Folder, Layer.merge(NodeServices.layer, NodeCrypto.layer)))((it) => {
  it.effect("lets in once, whoever is first, and leaves the secret nowhere", () =>
    Effect.gen(function* () {
      const secret = yield* issueOwnSignIn();
      const fs = yield* FileSystem.FileSystem;
      const names = yield* fs.readDirectory((yield* DataDirectory).path, { recursive: true });
      expect(names.join()).not.toContain(secret);
      const tries = Array.from({ length: 5 }, () => redeemOwnSignIn(secret));
      const redeemed = yield* Effect.all(tries, { concurrency: "unbounded" });
      expect(redeemed.filter((isRight) => isRight)).toHaveLength(1);
    }),
  );

  it.effect("lets nobody in after a minute, nor by another secret", () =>
    Effect.gen(function* () {
      const [late, other] = [yield* issueOwnSignIn(), yield* issueOwnSignIn()];
      expect(yield* redeemOwnSignIn("../setup-link")).toBe(false);
      expect(yield* redeemOwnSignIn(other)).toBe(true);
      yield* TestClock.adjust("61 seconds");
      expect(yield* redeemOwnSignIn(late)).toBe(false);
    }),
  );
});
