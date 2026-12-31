// @module-tag database
import { expect, layer } from "@effect/vitest";
import { printedText, runToEnd } from "@loft/plugin/server/EnvironmentProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";

import { EnvironmentPrograms } from "../src/environments/EnvironmentPrograms.ts";
import { environment, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("runs a program in its folder, with its variables beside those there are", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const programs = yield* EnvironmentPrograms;
      const out = printedText({ most: 1000 });
      const exitCode = yield* runToEnd(
        programs.open(
          yield* environment((yield* zone).id),
          {
            argv: ["sh", "-c", 'pwd -P; echo "$TIDE"; test -n "$PATH"; echo $?; cat'],
            cwd: folder,
            env: { TIDE: "at 'dawn' $HOME" },
          },
          { stdout: out.take, stderr: () => {} },
        ),
        { input: new TextEncoder().encode("heard"), timeout: Duration.seconds(20), late: () => "late" as const },
      ).pipe(Effect.scoped);
      expect({ exitCode, text: out.whole().text }).toEqual({
        exitCode: 0,
        text: `${folder}\nat 'dawn' $HOME\n0\nheard`,
      });
    }),
  );

  it.effect("holds nothing back of what a program says that talks with somebody, whatever byte it ends with", () =>
    Effect.gen(function* () {
      const programs = yield* EnvironmentPrograms;
      const heard = yield* Queue.unbounded<number>();
      const said = {
        stdout: (bytes: Uint8Array) => {
          Queue.offerAllUnsafe(heard, bytes);
        },
        stderr: () => {},
      };
      // The end of another program is looked for by this byte, and it says no more until it is answered.
      const program = yield* programs.open(
        yield* environment((yield* zone).id),
        { argv: ["sh", "-c", String.raw`printf 'a\033'; read -r line; printf '%s' "$line"`] },
        said,
        { isTalking: true },
      );
      expect(yield* Queue.takeN(heard, 2)).toEqual([97, 27]);
      yield* program.write(new TextEncoder().encode("b\n"));
      expect(yield* Queue.take(heard)).toBe(98);
    }).pipe(Effect.scoped),
  );

  it.effect("ends what a program has started, but for what has a session of its own", () =>
    Effect.gen(function* () {
      const programs = yield* EnvironmentPrograms;
      const here = yield* environment((yield* zone).id);
      const run = Effect.fnUntraced(function* (script: string) {
        const out = printedText({ most: 1000 });
        yield* runToEnd(programs.open(here, { argv: ["sh", "-c", script] }, { stdout: out.take, stderr: () => {} }), {
          timeout: Duration.seconds(20),
          late: () => "late" as const,
        }).pipe(Effect.scoped);
        return out.whole().text.trim().split("\n");
      });
      // It has left before its starter ends.
      const quiet = "> /dev/null 2>&1 < /dev/null &";
      const [plain = "", own = ""] = yield* run(
        `sleep 300 ${quiet} echo $!; $(command -v setsid || echo "perl -MPOSIX -e POSIX::setsid();exec@ARGV") sleep 300 ${quiet} echo $!; sleep 1`,
      );
      // It is told to end as its starter has, and takes a moment.
      const [first] = yield* run(
        `for _ in $(seq 1 100); do kill -0 ${plain} 2>/dev/null || break; sleep 0.1; done; kill -0 ${plain} 2>/dev/null && echo lives || echo gone`,
      );
      const seen = [first, ...(yield* run(`kill -0 ${own} 2>/dev/null && echo lives || echo gone`))];
      yield* run(`kill ${own}`);
      expect(seen).toEqual(["gone", "lives"]);
    }),
  );
});
