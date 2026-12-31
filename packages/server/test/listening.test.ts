// @module-tag database
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { isUnder, readListening } from "../src/environments/listening.ts";
import { makePluginEnvironments } from "../src/plugins/environments.ts";
import { TerminalStoreLive } from "../src/terminals/TerminalStoreLive.ts";
import { environment, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call } from "./support/plain.ts";

/** As Linux has them in `/proc`, in the parts of `ports.sh`. */
const LINUX = [
  "linux\n---\n",
  // Node, twice; one of nobody known; one that only its own network reaches; Python; one on
  // an address of IPv6, which has only the name of its thread; and Node behind that, whose thread has another name.
  "   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 551 1 0\n",
  "   1: 00000000000000000000000001000000:1435 00000000000000000000000000000000:0000 0A 0:0 00:0 0 1000 0 552 1 0\n",
  "   2: 00000000:0016 00000000:0000 0A 00000000:00000000 00:00000000 00000000     0        0 553 1 0\n",
  "   3: 0201A8C0:0CEA 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 554 1 0\n",
  "   4: 0100007F:1F40 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 555 1 0\n",
  "   5: 0000000000000000FFFF00000100007F:2328 0:0 0A 0:0 00:0 0 1000 0 556 1 0\n",
  "   6: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 557 1 0\n",
  "---\n",
  "/proc/10/fd:\n/proc/11/fd:\nlrwx------ 1 kim kim 64 Dec 26 10:00 20 -> socket:[551]\n",
  "lrwx------ 1 kim kim 64 Dec 26 10:00 21 -> socket:[552]\n/proc/12/fd:\n",
  "lrwx------ 1 kim kim 64 Dec 26 10:00 3 -> socket:[555]\n/proc/13/fd:\nlrwx------ 1 kim kim 64 Dec 26 10:00 4 -> socket:[556]\n",
  "/proc/14/fd:\nlrwx------ 1 kim kim 64 Dec 26 10:00 4 -> socket:[557]\n",
  "---\n",
  "10 (sh) S 1 10 10 0 -1 4194304\n11 (MainThread) x) S 10 10 10 0 -1 4194304\n",
  "12 (python3) S 1 10 10 0 -1 4194304\n13 (other) S 1 13 13 0 -1 4194304\n",
  "14 (node-MainThread) S 1 14 14 0 -1 4194304\n",
  "---\n",
  "==> /proc/10/cmdline <==\nsh\0-c\0\n==> /proc/11/cmdline <==\n/usr/bin/node\0/srv/a b\0\n",
  "==> /proc/12/cmdline <==\npython3\0\n==> /proc/13/cmdline <==\n",
  "\n==> /proc/14/cmdline <==\nnode\0server.js\0",
].join("");
/** As `lsof` and `ps` of macOS print it. */
const MACOS = [
  "other\n---\n",
  "p11\ncnode (vite) x\nf20\nn127.0.0.1:5173\nf21\nn[::1]:5173\np12\ncpython3\nf3\nn*:8000\nf4\nn192.168.1.2:9000\n",
  "---\n   10     1\n   11    10\n   12     1\n",
].join("");

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("reads which ports are listened on, and whether a shell has to do with it", () =>
    Effect.sync(() => {
      const read = readListening(LINUX);
      expect(read.listeners).toEqual([
        { port: 22, pid: undefined, program: undefined },
        { port: 3000, pid: 14, program: "node" },
        { port: 5173, pid: 11, program: "node" },
        { port: 8000, pid: 12, program: "python3" },
        { port: 9000, pid: 13, program: "other" },
      ]);
      const shell = new Set([10]);
      // One was started by the shell, one is only in its session still, and one is neither. Of one nothing is known.
      expect([11, 12, 13, undefined].map((pid) => isUnder(read, pid, shell))).toEqual([true, true, false, false]);

      const other = readListening(MACOS);
      expect(other.listeners).toEqual([
        { port: 5173, pid: 11, program: "node (vite) x" },
        { port: 8000, pid: 12, program: "python3" },
      ]);
      expect([11, 12].map((pid) => isUnder(other, pid, shell))).toEqual([true, false]);
    }),
  );

  it.effect("knows the ports that commands of a project listen on from those of others", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { id: zoneId } = yield* zone;
      const local = yield* environment(zoneId);
      const [own, other] = [yield* thread([local]), yield* thread([local])];
      const program = `const s = require("node:net").createServer().listen(0, "127.0.0.1", () => require("node:fs").writeFileSync("port", String(s.address().port)))`;
      yield* start(own.id, call("bash", { command: `node -e '${program}'`, cwd: local.cwd }));
      const port = Number(
        yield* fs.readFileString(`${local.cwd}/port`).pipe(
          Effect.orElseSucceed(() => ""),
          waitUntil("the program to listen", (text) => text !== ""),
        ),
      );
      const { listening } = yield* makePluginEnvironments().pipe(Effect.provide(TerminalStoreLive));
      const of = (projectId: typeof own.projectId) =>
        Effect.map(listening(local, projectId), (all) => all.find((one) => one.port === port));
      // It may listen before it is written down which process its terminal has.
      const known = yield* of(own.projectId).pipe(
        waitUntil("the port to be the project's", (one) => one?.isOwn === true),
      );
      const seen = { own: known, other: yield* of(other.projectId), port };
      expect(seen.own).toMatchObject({ port: seen.port, program: "node", isOwn: true });
      expect(seen.other).toMatchObject({ port: seen.port, isOwn: false });
    }),
  );
});
