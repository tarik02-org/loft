import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { HostProblem } from "../Host.ts";
import { environmentOf, FILES, keyIn } from "./config.ts";
import type { StoredHost } from "./HostStore.ts";
import { Ways } from "./Ways.ts";

const WITHIN = Duration.seconds(60);
const DENIED = /Permission denied/;
const CHANGED = /REMOTE HOST IDENTIFICATION HAS CHANGED/;

/** What it says of itself is of no use to a person: where the files were, and what the shell of the host said. */
const lastWords = (said: string) => {
  const lines = said.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]));
  return lines.at(-1) ?? "It did not answer";
};

/** Asks hosts for their keys, as `ssh` itself has them on the way that it goes. */
export const makeHostKeys = Effect.fn("makeHostKeys")(function* () {
  const ways = yield* Ways;
  const random = yield* SecureRandom.SecureRandom;

  /** Goes there without signing in at the last one, and has what is known of keys after that. */
  const go = Effect.fnUntraced(function* (hops: ReadonlyArray<StoredHost>) {
    const id = yield* random.uuidV4();
    return yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { folder, name } = yield* ways.prepare(id, hops, { isLasting: true });
      const options = ["StrictHostKeyChecking=accept-new", "PreferredAuthentications=none", "BatchMode=yes"];
      const child = yield* spawner.spawn(
        ChildProcess.make(
          "ssh",
          ["-F", `${folder}/${FILES.config}`, ...options.flatMap((option) => ["-o", option]), name, "true"],
          {
            env: environmentOf(folder),
            extendEnv: true,
            stdin: "ignore",
          },
        ),
      );
      const [said] = yield* Effect.all([Stream.mkString(Stream.decodeText(child.all)), child.exitCode], {
        concurrency: 2,
      });
      const known = yield* fs.readFileString(`${folder}/${FILES.known}`);
      return { said, key: keyIn(known, name) };
    }).pipe(
      Effect.scoped,
      Effect.timeoutOption(WITHIN),
      Effect.map(Option.getOrElse(() => ({ said: "It did not answer in a minute", key: undefined }))),
      Effect.ensuring(ways.forget(id)),
      Effect.catchTag(["PlatformError", "CredentialMissing"], ({ message }) =>
        Effect.fail(new HostProblem({ detail: message })),
      ),
      Effect.provide(NodeServices.layer),
    );
  });

  return {
    /** The key that the last of these shows now; of the others, it has to be trusted already. */
    shownBy: Effect.fn("HostKeys.shownBy")(function* (hops: ReadonlyArray<StoredHost>) {
      const last = hops.at(-1);
      const first = yield* go(hops);
      const isAnother = last?.key !== null && CHANGED.test(first.said);
      const { said, key } =
        isAnother && last !== undefined ? yield* go([...hops.slice(0, -1), { ...last, key: null }]) : first;
      if (key !== undefined) {
        return key;
      }
      // The last one was not even asked, so it was one before it.
      return yield* new HostProblem({
        detail: DENIED.test(said)
          ? `A host on the way to ${last?.name} asks for something by hand. Open the terminal of ${last?.name}: it shows the key.`
          : `${last?.name}: ${lastWords(said)}`,
      });
    }),
  };
});
