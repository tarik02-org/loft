import { RemoteError } from "@earendil-works/pi-env";
import type { Transport, TransportEvents } from "@earendil-works/pi-env";
import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Duration from "effect/Duration";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { EnvironmentProviders } from "./EnvironmentProviders.ts";
import { daemonName, SupportPrograms } from "./SupportPrograms.ts";
import { sandboxPrograms } from "./paths.ts";
import { MachineClosed } from "./failures.ts";
import { runInside } from "./inside.ts";
import type { Inside } from "./inside.ts";
import { ProviderError } from "@loft/plugin/server/EnvironmentProvider";

const PLATFORMS = { Linux: "linux", Darwin: "darwin" } as const;
const ARCHITECTURES = { x86_64: "x64", aarch64: "arm64", arm64: "arm64" } as const;

const isKey = <Of extends object>(of: Of, key: string | undefined): key is Extract<keyof Of, string> =>
  key !== undefined && Object.hasOwn(of, key);

/**
 * Pi's daemon in machines that Loft made: put there over the provider's stream of bytes, and spoken with over the same.
 * It is all that Loft needs in one to run commands, keep terminals and reach files.
 */
export const makeDaemons = Effect.fn("makeDaemons")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const { gone } = yield* EnvironmentProviders;
  const support = yield* SupportPrograms;
  const run = Effect.runPromiseWith(yield* Effect.context());

  /** The daemon for a machine as `uname -sm` describes it. */
  const daemonFor = Effect.fnUntraced(function* (described: string) {
    const [platform, arch] = described.trim().split(" ");
    if (!isKey(PLATFORMS, platform) || !isKey(ARCHITECTURES, arch)) {
      return yield* new ProviderError({ reason: "Refused", detail: `Loft doesn't support ${described.trim()}` });
    }
    const name = daemonName({ platform: PLATFORMS[platform], arch: ARCHITECTURES[arch] });
    const file = yield* Effect.catchTag(support.soon(name), "SetupFailed", ({ detail }) =>
      Effect.fail(new ProviderError({ reason: "Unavailable", detail })),
    );
    const bytes = yield* Effect.orDie(fs.readFile(file));
    return { bytes, hash: yield* Effect.orDie(digest.digestHex(Digest.sha256, bytes)) };
  });

  /** Where the daemon is in a machine, which gets it first if need be, and the home folder there. */
  const install = Effect.fnUntraced(function* (inside: Inside) {
    const ask = Effect.fnUntraced(function* (argv: ReadonlyArray<string>, input?: Uint8Array) {
      const ran = yield* runInside(inside, argv, input === undefined ? {} : { input, timeout: Duration.minutes(5) });
      return { ...ran, text: new TextDecoder().decode(ran.stdout).trim() };
    });
    const [described, said] = yield* Effect.all([ask(["uname", "-sm"]), ask(["printenv", "HOME"])], { concurrency: 2 });
    const { bytes, hash } = yield* daemonFor(described.text);
    // Images may leave it unsaid, and then programs do not know where to keep things.
    const home = said.text === "" ? "/root" : said.text;
    const folder = sandboxPrograms(home);
    const file = `${folder}/pi-env-${hash}`;
    // `env` has a shell run what is no program, so an empty file ends well and prints nothing.
    const tried = yield* ask(["env", `HOME=${home}`, file, "paths"]);
    if (tried.exitCode === 0 && tried.text !== "") {
      return { file, home };
    }
    const must = Effect.fnUntraced(function* (argv: ReadonlyArray<string>, input?: Uint8Array) {
      const { exitCode, stderr, text } = yield* ask(argv, input);
      return exitCode === 0
        ? text
        : yield* new ProviderError({ reason: "Refused", detail: `Couldn't install Pi's daemon: ${stderr.trim()}` });
    });
    // It gets its name once it is whole, so one that was cut off is never run.
    const part = `${file}.${yield* random.uuidV4()}`;
    yield* must(["mkdir", "-p", folder]);
    yield* must(["dd", `of=${part}`, "bs=65536"], bytes);
    if (Number.parseInt(yield* must(["wc", "-c", part]), 10) !== bytes.length) {
      yield* must(["rm", "-f", part]);
      return yield* new ProviderError({ reason: "Unavailable", detail: "Pi's daemon was only partly copied" });
    }
    yield* must(["chmod", "700", part]);
    yield* must(["mv", part, file]);
    return { file, home };
  });

  return {
    /** How Pi's connection reaches the daemon in whatever machine `find` answers, each time that it starts. */
    transport: (find: Effect.Effect<Inside, EnvironmentUnavailable>) => {
      const open = Effect.fnUntraced(function* (token: string, events: TransportEvents) {
        const scope = yield* Scope.make();
        const decoder = new TextDecoder();
        return yield* Effect.gen(function* () {
          const inside = yield* find;
          const { file, home } = yield* install(inside);
          const program = yield* inside.provider.open(
            inside.ref,
            ["env", `HOME=${home}`, file, "serve", "--token", token],
            {
              stdout: (bytes) => {
                events.data(bytes);
              },
              stderr: (bytes) => {
                events.log(decoder.decode(bytes, { stream: true }));
              },
            },
          );
          yield* program.exited.pipe(
            Effect.match({
              onSuccess: (code) => `Pi's daemon ended with exit code ${code}`,
              onFailure: ({ message }) => message,
            }),
            // What was opened through it would go on without it.
            Effect.raceFirst(Effect.as(gone(inside.provider), "What made the environment is not there any more")),
            Effect.tap((reason) =>
              Effect.sync(() => {
                events.end(reason);
              }),
            ),
            Effect.forkIn(scope),
          );
          // One after another, whatever a provider has to wait for in between.
          const toWrite = yield* Queue.unbounded<Uint8Array>();
          yield* Queue.take(toWrite).pipe(Effect.flatMap(program.write), Effect.forever, Effect.forkIn(scope));
          return toWrite;
        }).pipe(
          Scope.provide(scope),
          Effect.onError(() => Scope.close(scope, Exit.void)),
          Effect.map((toWrite): Transport => ({
            write: (data) => {
              Queue.offerUnsafe(toWrite, data);
            },
            close: () => run(Scope.close(scope, Exit.void)),
          })),
        );
      });
      return (token: string, events: TransportEvents, signal: AbortSignal): Promise<Transport> =>
        run(
          open(token, events).pipe(
            // An error of its own reaches whoever waits as it is, and another one only as a defect of ours.
            Effect.catchTag(["EnvironmentUnavailable", "ProviderError"], (error) =>
              Effect.fail(
                error._tag === "EnvironmentUnavailable"
                  ? new MachineClosed(error)
                  : new RemoteError({ code: "spawn_error", message: error.message, lost: true }),
              ),
            ),
          ),
          { signal },
        );
    },
  };
});
