import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { filledDatabase } from "@loft/database/testing/DatabaseTest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Digest from "effect/crypto/Digest";

import { migrate } from "../../../src/database/Database.ts";
import { clockWith } from "@loft/domain/testing/clockWith";

/** What is in the migrations, so that one that is changed makes a template of its own. */
const version = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const folder = new URL("../../../src/database/migrations", import.meta.url).pathname;
  const names = (yield* fs.readDirectory(folder, { recursive: true })).filter((name) => name.endsWith(".ts"));
  const texts = yield* Effect.forEach(names.toSorted(), (name) => fs.readFileString(`${folder}/${name}`));
  return (yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(texts.join("\0")))).slice(0, 16);
}).pipe(Effect.provide([NodeServices.layer, NodeCrypto.layer]));

/** Whichever test comes first makes it for all, so its rows are not of that one's time: they are older than any other. */
const longAgo = clockWith(Clock.Clock.defaultValue(), { now: () => 0 });

/** A database as a server finds it that has started before. */
export const MigratedDatabase = filledDatabase(version, Effect.provideService(migrate, Clock.Clock, longAgo));
